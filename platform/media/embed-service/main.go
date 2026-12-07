// embed-service streams media for link previews from URLs that don't redirect. See README.md.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

// How long a resolver's find is reused (see cachedResolver).
const resolveCacheTTL = time.Minute

type config struct {
	port              string
	version           string
	clipperURL        string
	clipperToken      string
	s3Endpoint        string
	s3Region          string
	s3AccessKeyID     string
	s3SecretAccessKey string
}

func loadConfig() (config, error) {
	c := config{
		port:              envOr("PORT", "8080"),
		version:           envOr("VERSION", "unknown"),
		clipperURL:        os.Getenv("CLIPPER_SERVICE_URL"),
		clipperToken:      os.Getenv("CLIPPER_API_TOKEN"),
		s3Endpoint:        os.Getenv("S3_ENDPOINT"),
		s3Region:          envOr("S3_REGION", "garage"),
		s3AccessKeyID:     os.Getenv("S3_ACCESS_KEY_ID"),
		s3SecretAccessKey: os.Getenv("S3_SECRET_ACCESS_KEY"),
	}
	var missing []string
	for _, required := range [][2]string{
		{"CLIPPER_SERVICE_URL", c.clipperURL},
		{"CLIPPER_API_TOKEN", c.clipperToken},
		{"S3_ENDPOINT", c.s3Endpoint},
		{"S3_ACCESS_KEY_ID", c.s3AccessKeyID},
		{"S3_SECRET_ACCESS_KEY", c.s3SecretAccessKey},
	} {
		if required[1] == "" {
			missing = append(missing, required[0])
		}
	}
	if len(missing) > 0 {
		return c, fmt.Errorf("missing environment variables: %s", strings.Join(missing, ", "))
	}
	return c, nil
}

func main() {
	// The image has no shell or curl, so its health check is this binary.
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(logger); err != nil {
		logger.Error("embed-service stopped", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	// `nx serve` runs from the project directory, where `nx setup environment` writes .env.local.
	if err := loadDotenv(".env.local"); err != nil {
		return err
	}
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	objects, err := NewS3(cfg.s3Endpoint, cfg.s3Region, cfg.s3AccessKeyID, cfg.s3SecretAccessKey)
	if err != nil {
		return err
	}
	clipper := NewClipperService(cfg.clipperURL, cfg.clipperToken)

	server := &http.Server{
		Addr: ":" + cfg.port,
		Handler: newMux(cfg.version, &EmbedsHandler{
			resolvers: map[string]Resolver{
				"clipper": newCachedResolver(ClipperResolver{clipper: clipper}, resolveCacheTTL),
			},
			objects: objects,
			logger:  logger,
		}),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// No write timeout: a slow client may take a while to download a whole video.
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	errs := make(chan error, 1)
	go func() {
		logger.Info("listening", "port", cfg.port, "version", cfg.version)
		errs <- server.ListenAndServe()
	}()

	select {
	case err := <-errs:
		return err
	case <-ctx.Done():
	}
	logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil && !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return nil
}

func newMux(version string, embeds http.Handler) *http.ServeMux {
	mux := http.NewServeMux()
	// GET patterns match HEAD too.
	mux.Handle("GET /embeds/{app}/{file}", embeds)
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, map[string]string{"version": version})
	})
	return mux
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(value)
}

func healthcheck() int {
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://127.0.0.1:" + envOr("PORT", "8080") + "/api/health")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		fmt.Fprintln(os.Stderr, "health check returned", res.Status)
		return 1
	}
	return 0
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

// loadDotenv sets the variables in a dotenv file that aren't already set. A missing file is fine:
// only local runs have one.
func loadDotenv(path string) error {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer file.Close()

	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		name, value, ok := strings.Cut(strings.TrimPrefix(line, "export "), "=")
		if !ok {
			continue
		}
		name, value = strings.TrimSpace(name), strings.TrimSpace(value)
		if len(value) >= 2 && (value[0] == '"' || value[0] == '\'') && value[len(value)-1] == value[0] {
			value = value[1 : len(value)-1]
		}
		if _, set := os.LookupEnv(name); !set {
			os.Setenv(name, value)
		}
	}
	return scanner.Err()
}
