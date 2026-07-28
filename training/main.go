package main

import (
	"embed"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"

	"training/internal"
)

//go:embed web/*
var webFS embed.FS

func main() {
	port := "8080"
	if p := os.Getenv("TRAINING_PORT"); p != "" {
		port = p
	}

	store := internal.NewStore(".")
	handler := internal.NewHandler(store, webFS)

	staticFS, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatal(err)
	}
	staticHandler := http.FileServer(http.FS(staticFS))

	mux := http.NewServeMux()
	mux.Handle("/", staticHandler)
	mux.HandleFunc("/api/submit", handler.HandleSubmit)
	mux.HandleFunc("/api/undo", handler.HandleUndo)
	mux.HandleFunc("/api/data", handler.HandleData)
	mux.HandleFunc("/api/presets", handler.HandlePresets)

	listener, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		log.Fatal(err)
	}
	addr := "http://127.0.0.1:" + port

	openBrowser(addr)

	log.Println("Training running at", addr)
	log.Fatal(http.Serve(listener, mux))
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	cmd.Start()
}
