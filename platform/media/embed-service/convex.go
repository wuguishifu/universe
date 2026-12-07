package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Convex runs public queries through a Convex deployment's HTTP API.
type Convex struct {
	url    string
	client *http.Client
}

func NewConvex(url string) *Convex {
	return &Convex{
		url:    strings.TrimRight(url, "/"),
		client: &http.Client{Timeout: 10 * time.Second},
	}
}

type convexResponse struct {
	Status       string          `json:"status"`
	Value        json.RawMessage `json:"value"`
	ErrorMessage string          `json:"errorMessage"`
}

// Query runs the query at path (e.g. "clipper/share:embedObject") and decodes its value into out.
func (c *Convex) Query(ctx context.Context, path string, args any, out any) error {
	body, err := json.Marshal(map[string]any{"path": path, "args": args, "format": "json"})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url+"/api/query", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("convex %s: %w", path, err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("convex %s: %w", path, err)
	}

	var decoded convexResponse
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return fmt.Errorf("convex %s: HTTP %d: %s", path, res.StatusCode, truncate(raw, 200))
	}
	if decoded.Status != "success" {
		return fmt.Errorf("convex %s: %s", path, decoded.ErrorMessage)
	}
	return json.Unmarshal(decoded.Value, out)
}

func truncate(b []byte, n int) string {
	if len(b) > n {
		return string(b[:n]) + "…"
	}
	return string(b)
}
