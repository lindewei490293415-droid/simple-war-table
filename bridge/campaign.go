package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/encoding"
	"google.golang.org/grpc/status"
)

// campaignClient talks to campaign_srv's formal sngo business gRPC API
// (P1.5, docs/08-p15-campaign-api.md; replaces the P0 debug-console client).
//
// Wire contract (sngo-bridge grpcservice.go): unary /sngo.bridge.Business/Call
// with the "sno-json" JSON codec; request {"method","payload"}, response
// {"ok","data"}. campaign exposes 16 methods mirroring its debug commands;
// the payload is {"token","arg"} (payload-level auth: the bridge does not
// forward authorization metadata), and `arg` is byte-identical to the console
// argument, so every response parser in this BFF is unchanged.
//
// The connection is lazy and auto-reconnects (campaign restarts are
// tolerated); codes.Unavailable triggers one retry because every product
// command is idempotent (request_id / battle_id / chunk), so a retry can
// never double-apply.
type campaignClient struct {
	conn  *grpc.ClientConn
	token string
}

// bizContentSubtype selects the sno-json codec on both ends.
const bizContentSubtype = "sno-json"

// bizRequest / bizResponse mirror sngo-bridge's business envelope.
type bizRequest struct {
	Method  string `json:"method"`
	Payload string `json:"payload"`
}

type bizResponse struct {
	Ok    bool   `json:"ok"`
	Data  string `json:"data"`
	Error string `json:"error"`
}

// bizJSONCodec is the minimal JSON codec registered under the sngo name.
type bizJSONCodec struct{}

func (bizJSONCodec) Marshal(v any) ([]byte, error) {
	return json.Marshal(v)
}

func (bizJSONCodec) Unmarshal(data []byte, v any) error {
	return json.Unmarshal(data, v)
}

func (bizJSONCodec) Name() string { return bizContentSubtype }

func init() {
	encoding.RegisterCodec(bizJSONCodec{})
}

// campaignMethods maps the legacy console command word to the biz method name.
var campaignMethods = map[string]string{
	"CAMPAIGN_6V6":           "CampaignSixV6",
	"CAMPAIGN_FIGHT":         "CampaignFight",
	"CAMPAIGN_CLAIM":         "CampaignClaim",
	"CAMPAIGN_PROFILE":       "CampaignProfile",
	"CAMPAIGN_RESET":         "CampaignReset",
	"CAMPAIGN_REPLAY":        "CampaignReplay",
	"CAMPAIGN_REPORT":        "CampaignReport",
	"CAMPAIGN_WAIT":          "CampaignWait",
	"CAMPAIGN_STATUS":        "CampaignStatus",
	"ARMY_ENSURE":            "ArmyEnsure",
	"ARMY_STATE":             "ArmyState",
	"ARMY_MARCH":             "ArmyMarch",
	"ARMY_EVENTS":            "ArmyEvents",
	"ARMY_ENGAGE":            "ArmyEngage",
	"ARMY_RESET":             "ArmyReset",
	"GARRISON_ENSURE":        "GarrisonEnsure",
	"CAMPAIGN_PARAMS":        "CampaignParams",
	"CAMPAIGN_PARAMS_RELOAD": "CampaignParamsReload",
}

func newCampaignClient(addr, token string) (*campaignClient, error) {
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, fmt.Errorf("campaign client: %w", err)
	}
	return &campaignClient{conn: conn, token: token}, nil
}

// Close releases the underlying connection.
func (c *campaignClient) Close() {
	if c.conn != nil {
		_ = c.conn.Close()
	}
}

// Call runs one legacy-style campaign command ("CAMPAIGN_FIGHT 26045|...")
// and returns the handler's response text (byte-identical to the console era).
func (c *campaignClient) Call(cmd string, timeout time.Duration) (string, error) {
	out, err := c.callOnce(cmd, timeout)
	if err != nil && status.Code(err) == codes.Unavailable {
		time.Sleep(200 * time.Millisecond)
		return c.callOnce(cmd, timeout)
	}
	return out, err
}

func (c *campaignClient) callOnce(cmd string, timeout time.Duration) (string, error) {
	word, arg, ok := splitCommand(cmd)
	if !ok {
		return "", fmt.Errorf("campaign: bad command %q", cmd)
	}
	name, ok := campaignMethods[word]
	if !ok {
		return "", fmt.Errorf("campaign: unknown command %q", word)
	}
	if timeout <= 0 {
		timeout = 90 * time.Second
	}
	payload, err := json.Marshal(map[string]string{"token": c.token, "arg": arg})
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var resp bizResponse
	err = c.conn.Invoke(ctx, "/sngo.bridge.Business/Call",
		bizRequest{Method: name, Payload: string(payload)}, &resp,
		grpc.CallContentSubtype(bizContentSubtype))
	if err != nil {
		return "", fmt.Errorf("campaign biz %s: %w", name, err)
	}
	if !resp.Ok {
		return "", fmt.Errorf("campaign biz %s: %s", name, resp.Error)
	}
	return resp.Data, nil
}

// splitCommand splits "CMD arg..." on the first space.
func splitCommand(cmd string) (string, string, bool) {
	trimmed := strings.TrimSpace(cmd)
	if trimmed == "" {
		return "", "", false
	}
	if i := strings.IndexByte(trimmed, ' '); i >= 0 {
		return trimmed[:i], strings.TrimSpace(trimmed[i+1:]), true
	}
	return trimmed, "", true
}

// fetchReplay reassembles `CAMPAIGN_REPLAY <bid>|<i>` chunks into one SKRP.
func (c *campaignClient) fetchReplay(battleID, chunks int) ([]byte, error) {
	if battleID <= 0 || chunks <= 0 {
		return nil, fmt.Errorf("replay: battle=%d chunks=%d", battleID, chunks)
	}
	out := make([]byte, 0, chunks*6144)
	for i := 0; i < chunks; i++ {
		line, err := c.Call("CAMPAIGN_REPLAY "+strconv.Itoa(battleID)+"|"+strconv.Itoa(i), 10*time.Second)
		if err != nil {
			return nil, err
		}
		fields := strings.SplitN(line, "|", 4)
		if len(fields) != 4 || fields[0] != "OK" {
			return nil, fmt.Errorf("replay chunk %d: %s", i, truncate(line, 120))
		}
		total, err := strconv.Atoi(fields[1])
		if err != nil || total != chunks {
			return nil, fmt.Errorf("replay chunk %d: total=%s want=%d", i, fields[1], chunks)
		}
		raw, err := base64.StdEncoding.DecodeString(fields[3])
		if err != nil {
			return nil, fmt.Errorf("replay chunk %d: base64: %w", i, err)
		}
		out = append(out, raw...)
	}
	return out, nil
}
