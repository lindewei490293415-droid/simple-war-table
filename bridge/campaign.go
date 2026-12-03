package main

import (
	"bufio"
	"encoding/base64"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"time"
)

// campaignClient talks to the campaign service through skynet's debug console.
//
// P0 dev transport: the console is line based (`dbgcmd <addr> <CMD>`), one
// command per connection, response terminated by `<CMD OK>` / `<CMD Error>`.
// The service address is resolved from `list` per call (campaign restarts).
// P1 replaces this with a proper service API (see docs/04-handover §6).
type campaignClient struct {
	console string
	timeout time.Duration
}

func newCampaignClient(console string, timeout time.Duration) *campaignClient {
	return &campaignClient{console: console, timeout: timeout}
}

// Call runs one campaign debug command and returns its raw single-line output.
// The service address is resolved per call (`list`), so a campaign restart does
// not leave a stale address in the BFF. Transient dial failures are retried
// once: every product command is idempotent (request_id / battle_id / chunk),
// so a retry can never double-apply.
func (c *campaignClient) Call(cmd string, timeout time.Duration) (string, error) {
	out, err := c.callOnce(cmd, timeout)
	if err != nil && strings.Contains(err.Error(), "dial") {
		time.Sleep(200 * time.Millisecond)
		return c.callOnce(cmd, timeout)
	}
	return out, err
}

func (c *campaignClient) callOnce(cmd string, timeout time.Duration) (string, error) {
	service, err := c.serviceAddr()
	if err != nil {
		return "", err
	}
	if timeout <= 0 {
		timeout = c.timeout
	}
	return c.raw("dbgcmd "+service+" "+cmd, timeout)
}

func (c *campaignClient) serviceAddr() (string, error) {
	out, err := c.raw("list", 5*time.Second)
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(out, "\n") {
		if strings.Contains(line, "game/service/campaign_srv.lua") {
			return strings.Fields(line)[0], nil
		}
	}
	return "", fmt.Errorf("campaign service not found in console list")
}

// raw sends one console line and returns everything before the status marker.
func (c *campaignClient) raw(cmd string, timeout time.Duration) (string, error) {
	conn, err := net.DialTimeout("tcp", c.console, 3*time.Second)
	if err != nil {
		return "", fmt.Errorf("campaign console dial: %w", err)
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(timeout)); err != nil {
		return "", err
	}
	if _, err := io.WriteString(conn, cmd+"\n"); err != nil {
		return "", fmt.Errorf("campaign console write: %w", err)
	}
	reader := bufio.NewReaderSize(conn, 64*1024)
	var out strings.Builder
	for {
		line, readErr := reader.ReadString('\n')
		text := strings.TrimRight(line, "\r\n")
		switch {
		case strings.HasPrefix(text, "Welcome to"):
			// console banner
		case text == "<CMD OK>":
			return out.String(), nil
		case strings.HasPrefix(text, "<CMD Error>"):
			return "", fmt.Errorf("campaign: %s", strings.TrimSpace(text))
		case text != "":
			if out.Len() > 0 {
				out.WriteString("\n")
			}
			out.WriteString(text)
		}
		if readErr != nil {
			if readErr == io.EOF && out.Len() > 0 {
				return "", fmt.Errorf("campaign console: missing status marker")
			}
			return "", fmt.Errorf("campaign console read: %w", readErr)
		}
	}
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
