# setInterval 计时模型核查笔记 (2026-08)

验证目标：Chromium/WebView2 在**可见页面**上 `setInterval(1000)` 是否按"名义时间表"（start + k·1000）触发、
是否会出现 <1000ms 的相邻触发间隔、及 timer "对齐"(alignment) 的方向与影响。
全部结论基于 2026-08-18 抓取的 chromium/src `main` 分支源码与权威讨论。

## 1. 名义时间表（nominal cadence）— 已确认

源码：`third_party/blink/renderer/platform/timer.cc` `TimerBase::RunInternal()`（重复定时器重新排程）：

```cpp
// The next tick is `next_fire_time_ + repeat_interval_`, but if late
// wakeup happens we could miss ticks. To avoid posting immediate
// "catch-up" tasks, the next task targets the tick following a minimum
// interval of repeat_interval_ / 20.
base::TimeTicks now = TimerCurrentTimeTicks();
SetNextFireTime(
    (now + *repeat_interval_ / 20)
        .SnappedToNextTick(next_fire_time_, *repeat_interval_));
```

- 下一次触发 = 以 `next_fire_time_`（= 首次排程时间，即名义网格 `start + k·interval`）为锚的最早网格点，
  且 ≥ now + interval/20。**与上次实际触发时间无关** → 延迟触发不会把后面的触发推后，相位始终追回名义网格。
- 延迟 δ 后触发 → 下一间隔 = interval − δ（当 δ < 19/20·interval；δ 极大时跳过若干拍，间隔按模相消）。
  interval=1000ms 时：1043ms 后触发 → 下一拍 957ms，与声称的模式一致；最小恢复间隔 = 1000/20 = 50ms。
- 上层 `DOMTimer`（现位于 `third_party/blink/renderer/core/scheduler/dom_timer.cc`）经由
  `TimerBase::StartRepeating(timeout, FROM_HERE, precise)` 进入同一路径；`precise` 只决定
  `DelayPolicy`（kPrecise / kFlexibleNoSooner），不改变名义网格语义。
- 历史：2015 年提交 0d7bb8a“Fix the drift in repeating timers”（crbug 328700）确立该模型；
  whatwg/html#3151 中 Chrome 工程师明确描述：跨浏览器 UA 行为为
  "next interval = interval - fmod(now - next_fire_time, interval)"（提前一拍 +interval，迟一拍 −interval）。
  whatwg/html#9402 亦确认 Chrome/FF/Safari 均为 next_start = previous_start + interval（规范文本与之不符，issue 未合入）。

## 2. 可见页面上出现 <1000ms 的触发间隔 — 已确认（有直接观察记录）

- 上述源码本身即产生：迟触发 δ 之后必有 interval − δ 的"相位恢复"间隔 < interval（可见页面、无人为节流时同样成立）。
- whatwg/html#3151（2017）：10ms 间隔实测出现 <10 的值（引用测试 "Look for values <10 here"）；Chrome 工程师对
  "10 15 15 10 10 15 15" 的实测分布回复 "The values in the previous comment look fine to me"——即迟触发与提前相位
  修正交织是预期行为。另有 "we try to allow them to fire 500us early"（约 0.5ms 的提前触发容差，2017）。
- whatwg/html#9402 提及 crbug 1446025 “Chrome fires early sometimes”（2023）。
- 2015 年修复提交自带测试说明："make sure nothing bad happens if the timer fires a little earlier than expected
  (which can happen since the delay gets quantized down to milliseconds on some platforms)"。
- 推论（对丢弃 <1s 间隔的策略）：每个名义拍携带恰好一个 interval 的真实时间；缩短的间隔只是相位恢复，
  平均仍为 1000ms。丢弃"短间隔"= 永久丢失真实时长。

## 3. 对齐（alignment）— 方向为"只可延迟、不可提前"；但对间隔的影响仍可 <1000ms

- Blink 判定：`dom_timer.cc` `GetMaxHighResolutionInterval()` = 32ms（若 kAlignWakeUps 开且
  `kLowerHighResolutionTimerThreshold` 开则为 4ms）；`precise = timeout < 该值`。setInterval(1000) → 非 precise
  → `DelayPolicy::kFlexibleNoSooner`（"may not run any sooner than the specified time"）。
- 对齐算法：`base/message_loop/message_pump.cc` `AdjustDelayedRunTime`：`earliest_time.SnappedToNextTick(TimeTicks(), leeway)`
  （从 epoch 起按 leeway 网格**向上**取整），并 `min(aligned, latest_time)` → 绝不早于截止时间。
  Windows 分支：leeway > 16ms 时同样向上取整。leeway 默认（`base/task/task_features.cc`）：Win 16ms / 其他 8ms。
- 特征开关现状（main@2026）：`kAlignWakeUps` = FEATURE_DISABLED_BY_DEFAULT（历史上曾于 M107 前后全量上 stable，
  后默认回退关闭——精确回退版本未逐一核实）；`kAddTaskLeeway` 默认开；`kRunTasksByBatches` 在 Win/Mac/CrOS 默认开。
- 即使只靠 leeway 延迟：每次触发被 snap 推后 s_k ∈ [0, leeway)，而下一拍的锚仍是名义网格 →
  间隔 = interval + s_{k+1} − s_k，可低至 interval − leeway（1000ms 定时器约 984ms），**无需任何 jank**。
- 规范许可：HTML Spec "run steps after a timeout"：“Optionally, wait a further implementation-defined length of time.
  This is intended to allow user agents to pad timeouts … to optimize the power usage of the device.”
- 他厂对齐量级（对照）：Firefox 前台帧对齐 16ms；Safari 非交互跨源帧对齐 30ms（blink-dev z3A3J3OZRv）。
- Firefox 明确允许小幅**提前**触发（bug 1831014，"allow timers to fire slightly ahead of their scheduled time"）。

## 4. WebView2 差异

- 官方 browser-features 页（2026-06 修订）未列出任何定时器相关差异；没有 WebView2 文档复述 setInterval 节奏。
- 隐藏判据：`CoreWebView2Controller::IsVisible`（IsVisibleChanged 事件）→ WebContents 可见性 →
  走 Chromium 标准"后台页"节流路径（1Hz；隐藏 >5 分钟且满足条件后 → 1/min intensive throttling，
  developer.chrome.com/blog/timer-throttling-in-chrome-88）。实证：WebView2Feedback#3070“Collapsed 后 JS 节流到 1 秒间隔”。
- WebView2 特有注意点：
  1. 宿主窗口最小化/被遮挡**不会**自动置 hidden（不触发 visibilitychange，issues #2681、#4879，官方答复“by design”）——
     因此 IsVisible=false 确实是 WebView2 里唯一的 hidden 判据（需宿主代码显式切换）。
  2. Windows 默认 leeway 16ms + RunTasksByBatches 默认开 → 间隔抖动上限略高于 Lin/Mac 的 8ms。
  3. `--disable-background-timer-throttling` 等开关经 AdditionalBrowserArguments 仍可用（客户实测对隐藏窗口有效与否不一）。

## 明确标注的不确定项

- kAlignWakeUps 精确的"上量→回退"版本时间线未逐一核实（I2S 线程显示 M107 前后曾 100% beta/stable；当前 main 默认关闭）。
- setInterval 实际触发分布还受 OS 定时器分辨率影响（Windows 低分辨率时钟 ~15.6ms；Chromium 只对 precise 定时器提升分辨率）。
- WPT 无权威节拍测试：domenic 认为"probably too flaky"（whatwg/html#3151）；#3151 附带的
  setinterval-prevent-drift-manual.html 等 4 个 manual 测试未合入 WPT。
- WebView2 无一手文档；其行为证据 = 标准 Chromium 代码路径 + WebView2Feedback 反馈。

## 关键来源

- https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/platform/timer.cc (RunInternal)
- https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/core/scheduler/dom_timer.cc
- https://chromium.googlesource.com/chromium/src/+/main/base/message_loop/message_pump.cc (AdjustDelayedRunTime)
- https://chromium.googlesource.com/chromium/src/+/main/base/task/task_features.cc / task_features.h / delay_policy.h
- https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers
- https://github.com/whatwg/html/issues/3151 / https://github.com/whatwg/html/issues/9402
- https://issues.chromium.org/issues/40345027 ; crbug.com/328700 修复 0d7bb8a
- https://groups.google.com/a/chromium.org/g/blink-dev/c/Di3uO1eMVJ4 (Align Timers at 125 Hz I2S)
- https://groups.google.com/a/chromium.org/g/blink-dev/c/z3A3J3OZRv (unimportant cross-origin frames alignment)
- https://developer.chrome.com/blog/timer-throttling-in-chrome-88
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/browser-features
- https://github.com/MicrosoftEdge/WebView2Feedback/issues/3070 / #1172 / #155 / #2681 / #4879