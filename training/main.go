package main

import (
	"embed"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"

	"github.com/jchv/go-webview2"
	"training/internal"
)

//go:embed web/*
var webFS embed.FS

func main() {
	// GUI build (-ldflags "-H windowsgui"): no console exists, so all log
	// output goes to training.log next to the exe. Launch failures that used
	// to be visible on a console now live here.
	if lf := openLogFile(); lf != nil {
		defer lf.Close()
		log.SetOutput(lf)
	}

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

	go func() {
		log.Println("Training serving at", addr)
		log.Fatal(http.Serve(listener, mux))
	}()

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		WindowOptions: webview2.WindowOptions{
			Title:  "全能训练助手",
			Width:  900,
			Height: 650,
			Center: true,
		},
	})
	if w == nil {
		log.Fatal("无法创建应用窗口：系统缺少 Microsoft Edge WebView2 Runtime，请安装后重试（https://developer.microsoft.com/microsoft-edge/webview2/）")
	}
	defer w.Destroy()
	w.Navigate(addr)
	w.Run()
}

func openLogFile() *os.File {
	dir := "."
	if exe, err := os.Executable(); err == nil {
		dir = filepath.Dir(exe)
	}
	f, err := os.Create(filepath.Join(dir, "training.log"))
	if err != nil {
		return nil
	}
	return f
}
