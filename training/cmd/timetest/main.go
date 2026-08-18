package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"

	"training/internal"
)

//go:embed measure.html
var pageFS embed.FS

//go:embed instrument.js
var instrumentFS embed.FS

type uiSample struct {
	T int    `json:"t"`
	D int    `json:"d"`
	B string `json:"b"`
	J int    `json:"j"`
	L int    `json:"l"`
	V string `json:"v"`
}

type measureBatch struct {
	Gaps    []float64  `json:"gaps"`
	Gaps2   []float64  `json:"gaps2"`
	Seq     []uiSeq    `json:"seq"`
	Longs   []float64  `json:"longs"`
	Samples []uiSample `json:"samples"`
	Done    bool       `json:"done"`
	X       string     `json:"x"`
}

type uiSeq struct {
	T int    `json:"t"`
	V string `json:"v"`
}

type collector struct {
	mu      sync.Mutex
	gaps    []float64
	longs   []float64
	samples []uiSample
	seq     []uiSeq
	done    bool
}

func (c *collector) add(b measureBatch) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gaps = append(c.gaps, b.Gaps...)
	c.gaps = append(c.gaps, b.Gaps2...)
	c.seq = append(c.seq, b.Seq...)
	c.longs = append(c.longs, b.Longs...)
	c.samples = append(c.samples, b.Samples...)
	c.done = c.done || b.Done
	if len(b.Samples) > 0 || b.X != "" || len(b.Gaps2) > 0 {
		fmt.Printf("[%s] batch: samples=%d g2=%v x=%s done=%v\n", time.Now().Format("15:04:05.000"), len(b.Samples), b.Gaps2, b.X, b.Done)
	}
}

func (c *collector) isDone() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.done
}

func (c *collector) snapshot() ([]float64, []float64, []uiSample, []uiSeq, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.gaps, c.longs, c.samples, c.seq, c.done
}

func pct(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	i := int(p / 100 * float64(len(sorted)))
	if i >= len(sorted) {
		i = len(sorted) - 1
	}
	return sorted[i]
}

func sum(v []float64) float64 {
	s := 0.0
	for _, x := range v {
		s += x
	}
	return s
}

func maxOrZero(v []float64) float64 {
	m := 0.0
	for _, x := range v {
		if x > m {
			m = x
		}
	}
	return m
}

type stats struct {
	n            int
	min, max     float64
	p50, p90     float64
	p95, p99     float64
	mean         float64
	sub1000      int
	over1100     int
	over1500     int
	stall2000    int
	catchupN     int
	maxJump      int
	freezeN      int
	steps        int
}

func analyze(gaps []float64) stats {
	var st stats
	if len(gaps) == 0 {
		return st
	}
	st.n = len(gaps)
	sorted := append([]float64{}, gaps...)
	sort.Float64s(sorted)
	st.min = sorted[0]
	st.max = sorted[len(sorted)-1]
	st.p50 = pct(sorted, 50)
	st.p90 = pct(sorted, 90)
	st.p95 = pct(sorted, 95)
	st.p99 = pct(sorted, 99)
	st.mean = sum(gaps) / float64(len(gaps))
	for _, g := range gaps {
		if g < 1000 {
			st.sub1000++
		}
		if g > 1100 {
			st.over1100++
		}
		if g > 1500 {
			st.over1500++
		}
		if g >= 2000 {
			st.stall2000++
		}
	}
	acc := 0.0
	for _, g := range gaps {
		if g > 5000 {
			st.freezeN++
			acc = 0
			continue
		}
		acc += g / 1000
		steps := int(acc + 1e-9)
		if steps > 1 {
			st.catchupN++
			if steps > st.maxJump {
				st.maxJump = steps
			}
		}
		if steps == 0 {
			continue
		}
		acc -= float64(steps)
		st.steps += steps
	}
	return st
}

func printStats(label string, st stats) {
	if st.n == 0 {
		fmt.Printf("  [%s] 无数据\n", label)
		return
	}
	fmt.Printf("  [%s] 采集 %d 拍（合计 %.1fs）\n", label, st.n, st.mean*float64(st.n)/1000)
	fmt.Printf("    间隔(ms): mean=%.1f min=%.0f p50=%.0f p90=%.0f p95=%.0f p99=%.0f max=%.0f\n",
		st.mean, st.min, st.p50, st.p90, st.p95, st.p99, st.max)
	fmt.Printf("    <1000ms(相位恢复): %d (%.2f%%)  >1100ms: %d  >1500ms: %d  >=2000ms(卡顿): %d\n",
		st.sub1000, 100.0*float64(st.sub1000)/float64(st.n), st.over1100, st.over1500, st.stall2000)
	fmt.Printf("    累加器回放: 补走事件 %d 次（最大单次跳 %d 秒） 冻结 %d 次 总步进 %d\n",
		st.catchupN, st.maxJump, st.freezeN, st.steps)
}

func appReport(samples []uiSample, seq []uiSeq, done bool) {
	if len(samples) == 0 {
		fmt.Println("  [真实应用] 无采样")
		return
	}
	durs := []int{}
	sticks := []uiSample{}
	for _, s := range samples {
		if s.D > 0 {
			durs = append(durs, s.D)
			if s.D > 1150 {
				sticks = append(sticks, s)
			}
		}
	}
	sort.Ints(durs)
	var p50, p95 int
	if len(durs) > 0 {
		p50 = durs[len(durs)/2]
		p95 = durs[len(durs)*95/100]
		if len(durs)*95/100 >= len(durs) {
			p95 = durs[len(durs)-1]
		}
	}
	n1150, n1500, n2000 := 0, 0, 0
	for _, d := range durs {
		if d > 1150 {
			n1150++
		}
		if d > 1500 {
			n1500++
		}
		if d > 2000 {
			n2000++
		}
	}
	jumps := []int{}
	longs := []int{}
	for _, s := range samples {
		if s.J != 0 {
			jumps = append(jumps, s.J)
		}
		if s.L > 0 {
			longs = append(longs, s.L)
		}
	}
	maxAbsJump := 0
	for _, j := range jumps {
		if j < 0 {
			j = -j
		}
		if j > maxAbsJump {
			maxAbsJump = j
		}
	}
	fmt.Println("  [真实应用取证]")
	fmt.Printf("    训练流程完成: %v  显示秒样本: %d  运行时长: %dms\n", done, len(durs), lastTime(samples))
	if len(durs) > 0 {
		fmt.Printf("    显示秒停留(ms): min=%d p50=%d p95=%d max=%d\n", durs[0], p50, p95, durs[len(durs)-1])
		fmt.Printf("    >1150ms: %d  >1500ms: %d  >2000ms: %d\n", n1150, n1500, n2000)
	}
	fmt.Printf("    Date.now() 跳变(±>300ms): %d 次 (最大 |Δ|=%dms)\n", len(jumps), maxAbsJump)
	for _, s := range samples {
		if s.V != "" {
			fmt.Printf("      [vis] t=%6dms  %s\n", s.T, s.V)
		}
	}
	if len(seq) > 0 {
		base := seq[0].T
		fmt.Printf("    [seq] onTick 文本序列（重复=文本未变）: 前80条\n")
		for i := 1; i < len(seq) && i <= 80; i++ {
			mark := "."
			if seq[i].V == seq[i-1].V {
				mark = "*"
			}
			fmt.Printf("      %s t=%6dms | %s\n", mark, seq[i].T-base, seq[i].V)
		}
	}
	fmt.Printf("    longtask: %d 个  max=%dms 总耗时=%dms\n", len(longs), maxInt(longs), sumInt(longs))
	if len(sticks) > 20 {
		fmt.Printf("    停留>1150ms 明细(前20/共%d):\n", len(sticks))
		sticks = sticks[:20]
	} else if len(sticks) > 0 {
		fmt.Printf("    停留>1150ms 明细(共%d):\n", len(sticks))
	}
	for _, s := range sticks {
		fmt.Printf("      t=%6dms  d=%5dms  -> %s\n", s.T, s.D, s.B)
	}
}

func lastTime(samples []uiSample) int {
	if len(samples) == 0 {
		return 0
	}
	return samples[len(samples)-1].T
}

func maxInt(v []int) int {
	m := 0
	for _, x := range v {
		if x > m {
			m = x
		}
	}
	return m
}

func sumInt(v []int) int {
	s := 0
	for _, x := range v {
		s += x
	}
	return s
}

func main() {
	seconds := flag.Int("seconds", 60, "measurement duration in seconds")
	minimize := flag.Bool("minimize", false, "minimize the window at 1/3 of the run")
	load := flag.Bool("load", false, "inject 250ms main-thread busy loops every 20s")
	app := flag.Bool("app", false, "forensic mode: run the REAL app page with auto-driven training")
	foreground := flag.Bool("foreground", false, "keep window topmost to avoid occlusion throttling")
	webdir := flag.String("webdir", "web", "web dir for -app mode")
	port := flag.String("port", "8099", "listen port")
	flag.Parse()

	c := &collector{}
	store := internal.NewStore(".")

	mux := http.NewServeMux()
	mux.HandleFunc("/api/measure", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var b measureBatch
		body = []byte(strings.ReplaceAll(string(body), "\"done\":1", "\"done\":true"))
		_ = json.Unmarshal(body, &b)
		c.add(b)
		fmt.Printf("[%s] measure samples=%d done=%v x=%s\n", time.Now().Format("15:04:05.000"), len(b.Samples), b.Done, b.X)
		w.WriteHeader(http.StatusOK)
	})

	if *app {
		diskRoot := os.DirFS(*webdir)
		mux.HandleFunc("/instrument.js", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
			inst, err := fs.ReadFile(diskRoot, "instrument.js")
			if err != nil {
				inst, _ = instrumentFS.ReadFile("instrument.js")
			}
			fmt.Printf("[%s] GET /instrument.js (disk=%d)\n", time.Now().Format("15:04:05.000"), len(inst))
			_, _ = w.Write(inst)
		})
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/" {
				idx, err := fs.ReadFile(diskRoot, "index.html")
				if err != nil {
					http.NotFound(w, r)
					return
				}
				idx = bytes.Replace(idx, []byte("</body>"), []byte("<script src=\"/instrument.js\"></script></body>"), 1)
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				_, _ = w.Write(idx)
				return
			}
			http.StripPrefix("/", http.FileServer(http.FS(diskRoot))).ServeHTTP(w, r)
		})
		h := internal.NewHandler(store, diskRoot)
		mux.HandleFunc("/api/submit", h.HandleSubmit)
		mux.HandleFunc("/api/undo", h.HandleUndo)
		mux.HandleFunc("/api/data", h.HandleData)
		mux.HandleFunc("/api/presets", h.HandlePresets)
	} else {
		page, _ := pageFS.ReadFile("measure.html")
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(page)
		})
	}

	ln, err := net.Listen("tcp", "127.0.0.1:"+*port)
	if err != nil {
		log.Fatal(err)
	}
	addr := "http://127.0.0.1:" + *port
	go func() {
		_ = http.Serve(ln, mux)
	}()

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		WindowOptions: webview2.WindowOptions{
			Title:  "计时测量",
			Width:  480,
			Height: 320,
			Center: true,
		},
	})
	if w == nil {
		log.Fatal("WebView2 不可用")
	}
	defer w.Destroy()

	if *minimize {
		hwnd := uintptr(w.Window())
		go func() {
			time.Sleep(time.Duration(*seconds/3) * time.Second)
			sw := windows.NewLazySystemDLL("user32.dll").NewProc("ShowWindow")
			if r, _, _ := sw.Call(hwnd, 6); r != 0 {
				fmt.Println(">>> 窗口已最小化 (SW_MINIMIZE)")
			}
		}()
	}

	if *foreground {
		hwnd := uintptr(w.Window())
		go func() {
			swp := windows.NewLazySystemDLL("user32.dll").NewProc("SetWindowPos")
			for {
				swp.Call(hwnd, 0xFFFFFFFF, 0, 0, 0, 0, 0x0001|0x0002|0x0010)
				time.Sleep(5 * time.Second)
			}
		}()
	}

	go func() {
		if *app {
			deadline := time.Now().Add(6 * time.Minute)
			for !c.isDone() && time.Now().Before(deadline) {
				time.Sleep(300 * time.Millisecond)
			}
			fmt.Println(">>> done detected, terminating")
			w.Dispatch(func() { w.Terminate() })
			return
		}
		time.Sleep(time.Duration(*seconds) * time.Second)
		w.Dispatch(func() { w.Terminate() })
	}()

	if *load {
		addr += "?load=1"
	}
	w.Navigate(addr)
	w.Run()

	gaps, longs, samples, seq, done := c.snapshot()

	fmt.Println("=== 计时测量报告 ===")
	if *app {
		appReport(samples, seq, done)
		return
	}
	whole := analyze(gaps)
	printStats("全程", whole)
	if *minimize && whole.n > 0 {
		split := whole.n / 3
		if split > 0 {
			printStats("最小化前(可见)", analyze(gaps[:split]))
			printStats("最小化后", analyze(gaps[split:]))
		}
	}
	fmt.Printf("longtask: %d 个  max=%.0fms  总耗时=%.0fms\n", len(longs), maxOrZero(longs), sum(longs))
}