package main

import "testing"

func TestValidateMarch(t *testing.T) {
	good := marchRequest{Role: 26045, RequestID: "m-1"}
	good.To.X, good.To.Y = 2200, 2200
	if err := validateMarch(&good); err != nil {
		t.Fatalf("valid march rejected: %v", err)
	}

	cases := []struct {
		name   string
		mutate func(*marchRequest)
	}{
		{"role", func(r *marchRequest) { r.Role = 0 }},
		{"request id", func(r *marchRequest) { r.RequestID = "bad id" }},
		{"empty request id", func(r *marchRequest) { r.RequestID = "" }},
		{"x out of range", func(r *marchRequest) { r.To.X = 4001 }},
		{"y negative", func(r *marchRequest) { r.To.Y = -1 }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := good
			tc.mutate(&req)
			if err := validateMarch(&req); err == nil {
				t.Fatalf("invalid march accepted: %+v", req)
			}
		})
	}
}
