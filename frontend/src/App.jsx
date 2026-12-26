import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowDownToLine,
  BarChart3,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  Cpu,
  Download,
  FileText,
  Gauge,
  LoaderCircle,
  Play,
  Server,
  ShieldAlert,
  Terminal,
  Upload,
  X,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const API = '/api'
const format = (n) => new Intl.NumberFormat('id-ID').format(n ?? 0)
const duration = (n) => `${Number(n ?? 0).toFixed(3)}s`
const formatMb = (bytes) => `${(Number(bytes ?? 0) / 1024 / 1024).toFixed(2)} MB`

const MODE_COLOR = {
  sequential: '#9aa3b2',
  threadpool: '#e0a044',
  processpool: '#536fe5',
}

function MetricCard({ icon: Icon, label, value, detail, tone }) {
  return (
    <article className="metric-card">
      <div className={`metric-icon ${tone}`}><Icon size={18} /></div>
      <div className="metric-copy">
        <p>{label}</p>
        <strong>{value}</strong>
        <span>{detail}</span>
      </div>
    </article>
  )
}

function ProcessorActivity({ mode, workers, totalCores, chunkSize }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const start = performance.now()
    const timer = setInterval(() => {
      setElapsed((performance.now() - start) / 1000)
    }, 100)
    return () => clearInterval(timer)
  }, [mode])

  const coreCount = Math.max(1, Math.min(16, totalCores || 1))
  const activeCount = mode === 'benchmark' ? coreCount : Math.min(coreCount, workers)
  const cores = Array.from({ length: coreCount }, (_, i) => i)

  return (
    <div className="cpu-activity-card" role="status" aria-live="polite">
      <div className="cpu-chip-wrap" aria-hidden="true">
        <div className="cpu-orbit" />
        <div className="cpu-pins cpu-pins-top"><i /><i /><i /></div>
        <div className="cpu-pins cpu-pins-bottom"><i /><i /><i /></div>
        <div className="cpu-pins cpu-pins-left"><i /><i /><i /></div>
        <div className="cpu-pins cpu-pins-right"><i /><i /><i /></div>
        <div className="cpu-die">
          <Cpu size={24} className="cpu-die-icon" />
        </div>
      </div>

      <div className="cpu-activity-body">
        <div className="cpu-activity-top">
          <span className="cpu-live-dot" />
          <strong>
            {mode === 'benchmark'
              ? 'Benchmark sweep sedang berjalan…'
              : `Memproses paralel di ${workers} worker core…`}
          </strong>
          <span className="cpu-timer">{elapsed.toFixed(1)}s</span>
        </div>
        <p>
          {mode === 'benchmark'
            ? `Menguji Sequential → ThreadPool (GIL) → ProcessPool (1–${coreCount}P) · chunk ~${format(chunkSize)} baris.`
            : `Byte-offset chunking (~${format(chunkSize)} baris/chunk) · cek terminal Flask untuk log PID real-time.`}
        </p>
        <div className="cpu-progress-track">
          <div className="cpu-progress-bar" />
        </div>
      </div>

      <div className="core-matrix" aria-label={`${activeCount} dari ${coreCount} core aktif`}>
        <span className="core-matrix-label">CORE LED · {activeCount}/{coreCount}</span>
        <div className="core-grid">
          {cores.map((idx) => {
            const active = idx < activeCount
            return (
              <span
                key={idx}
                className={`core-led ${active ? 'active' : ''} ${mode === 'benchmark' && active ? 'wave' : ''}`}
                style={active ? { animationDelay: `${idx * 0.14}s` } : undefined}
              >
                C{idx + 1}
              </span>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [health, setHealth] = useState({ cpu_count: 1, server_pid: '—', platform: '', python_version: '' })
  const [samples, setSamples] = useState([])
  const [sample, setSample] = useState('')
  const [file, setFile] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [workers, setWorkers] = useState(2)
  const [chunkSize, setChunkSize] = useState(50000)
  const [compareSeq, setCompareSeq] = useState(true)
  const [compareThread, setCompareThread] = useState(true)
  const [ipTab, setIpTab] = useState('error')
  const [loading, setLoading] = useState(false)
  const [benchmarking, setBenchmarking] = useState(false)
  const [result, setResult] = useState(null)
  const [benchmark, setBenchmark] = useState(null)
  const [error, setError] = useState('')
  const inputRef = useRef(null)

  useEffect(() => {
    Promise.all([
      fetch(`${API}/health`).then((r) => r.json()),
      fetch(`${API}/sample-logs`).then((r) => r.json()),
    ])
      .then(([h, s]) => {
        setHealth(h)
        setWorkers(Math.min(4, h.cpu_count || 1))
        setSamples(s.files || [])
      })
      .catch(() => setError('Backend tidak terhubung. Jalankan Flask pada port 5000.'))
  }, [])

  const chooseFile = (next) => {
    if (!next) return
    if (!/\.(log|txt)$/i.test(next.name)) {
      setError('Pilih file dengan ekstensi .log atau .txt.')
      return
    }
    setFile(next)
    setSample('')
    setError('')
    setResult(null)
  }

  const buildFormData = () => {
    const body = new FormData()
    if (file) body.append('file', file)
    else body.append('sample_filename', sample)
    body.append('chunk_size', String(chunkSize))
    body.append('max_workers', String(workers))
    return body
  }

  async function runAnalysis(event) {
    event.preventDefault()
    if (!file && !sample) {
      setError('Unggah file log atau pilih sample terlebih dahulu.')
      return
    }
    const body = buildFormData()
    body.append('compare_sequential', String(compareSeq))
    body.append('compare_threadpool', String(compareThread))
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const response = await fetch(`${API}/analyze`, { method: 'POST', body })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Analisis gagal.')
      setResult(payload)
    } catch (err) {
      setError(err.message || 'Gagal menghubungi backend.')
    } finally {
      setLoading(false)
    }
  }

  async function runBenchmark() {
    if (!file && !sample) {
      setError('Unggah file log atau pilih sample terlebih dahulu untuk benchmark.')
      return
    }
    const body = buildFormData()
    setBenchmarking(true)
    setError('')
    try {
      const response = await fetch(`${API}/benchmark`, { method: 'POST', body })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Benchmark gagal.')
      setBenchmark(payload)
      document.getElementById('benchmark')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (err) {
      setError(err.message || 'Gagal menjalankan benchmark.')
    } finally {
      setBenchmarking(false)
    }
  }

  const downloadJson = (data, filename) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
  }

  const metrics = result?.parallel
  const cfg = result?.config
  const displayedIps = ipTab === 'error'
    ? (metrics?.top_10_error_ips || [])
    : (metrics?.top_10_ips || [])
  const workerSummary = metrics?.workers_summary || []
  const maxWorkerLines = Math.max(1, ...workerSummary.map((w) => w.lines))
  const busy = loading || benchmarking

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#top">
          <span className="brand-mark"><Activity size={19} /></span>
          <span>log<span className="brand-accent">scope</span><small>SERVER INTELLIGENCE</small></span>
        </a>
        <div className="side-label">WORKSPACE</div>
        <a className="nav-item active" href="#dashboard"><BarChart3 size={17} />Dashboard</a>
        <a className="nav-item" href="#analysis"><FileText size={17} />Analisis log</a>
        <a className="nav-item" href="#workers"><Terminal size={17} />Bukti worker</a>
        <a className="nav-item" href="#benchmark"><Gauge size={17} />Benchmark KPT</a>

        <div className="sidebar-bottom">
          <div className="status-dot" />
          <div>
            <b>API tersambung</b>
            <small>{health.cpu_count} CPU core · PID {health.server_pid}</small>
          </div>
          <span className="online-dot" />
        </div>
        <div className="side-foot">
          KOMPUTASI PARALEL<br />
          <span>TIM 4 · KPT 2026</span>
        </div>
      </aside>

      <main id="top" className="main-content">
        <header className="topbar">
          <div className="breadcrumb">Workspace <span>/</span> <b>Dashboard</b></div>
          <div className="topbar-right">
            <span className="live-pill">
              <i /> SYSTEM ONLINE{health.platform ? ` · ${health.platform}` : ''}
            </span>
            <div className="avatar" title="Tim 4 KPT">T4</div>
          </div>
        </header>

        <section className="page-heading" id="dashboard">
          <div>
            <div className="eyebrow"><span /> SERVER LOG ANALYTICS · MAP-REDUCE</div>
            <h1>Analisis log server paralel</h1>
            <p>Deteksi IP error/penyerang, buktikan efek Python GIL, dan ukur speedup multi-proses.</p>
          </div>
          <div className="date-chip"><Clock3 size={15} /> BATCH PARALLEL ANALYSIS</div>
        </section>

        <form className="workspace-grid" onSubmit={runAnalysis} id="analysis">
          <section className="panel source-panel">
            <div className="panel-heading">
              <div className="heading-icon blue"><Server size={17} /></div>
              <div>
                <h2>Sumber data</h2>
                <p>Pilih file log yang ingin dianalisis</p>
              </div>
              <span className="step-tag">01</span>
            </div>
            <div
              className={`dropzone ${dragging ? 'dragging' : ''} ${file ? 'has-file' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); chooseFile(e.dataTransfer.files[0]) }}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
            >
              <input ref={inputRef} type="file" accept=".log,.txt" hidden onChange={(e) => chooseFile(e.target.files[0])} />
              <div className="upload-symbol">{file ? <FileText size={20} /> : <Upload size={20} />}</div>
              {file ? (
                <>
                  <strong>{file.name}</strong>
                  <span>{formatMb(file.size)} · Siap dianalisis</span>
                  <button
                    type="button"
                    className="remove-file"
                    onClick={(e) => { e.stopPropagation(); setFile(null) }}
                  >
                    <X size={14} />
                  </button>
                </>
              ) : (
                <>
                  <strong>Tarik file ke sini</strong>
                  <span>atau <em>telusuri perangkat</em></span>
                  <small>FORMAT .LOG / .TXT · MAKS 256 MB</small>
                </>
              )}
            </div>
            <div className="divider"><span>ATAU PILIH SAMPLE</span></div>
            <label className="field-label" htmlFor="sample">Sample log tersedia</label>
            <div className="select-wrap">
              <select
                id="sample"
                value={sample}
                onChange={(e) => { setSample(e.target.value); setFile(null); setResult(null) }}
              >
                <option value="">Pilih file sample...</option>
                {samples.map((item) => (
                  <option key={item.filename} value={item.filename}>
                    {item.filename} · {(item.size_bytes / 1024 / 1024).toFixed(1)} MB
                  </option>
                ))}
              </select>
              <ChevronDown size={16} />
            </div>
            {!samples.length && (
              <div className="sample-hint">
                Belum ada sample. Jalankan <code>python backend/generator.py</code> untuk membuatnya.
              </div>
            )}
          </section>

          <section className="panel config-panel">
            <div className="panel-heading">
              <div className={`heading-icon violet ${busy ? 'cpu-live' : ''}`}><Cpu size={17} /></div>
              <div>
                <h2>Konfigurasi proses</h2>
                <p>Atur parameter komputasi paralel (byte-offset chunking)</p>
              </div>
              <span className="step-tag">02</span>
            </div>
            <div className="control-block">
              <div className="control-top">
                <label htmlFor="workers">Jumlah worker</label>
                <span className="value-chip">{workers} <small>PROSES</small></span>
              </div>
              <input
                id="workers"
                className="range-input"
                type="range"
                min="1"
                max={health.cpu_count}
                value={workers}
                style={{
                  background: `linear-gradient(to right,#6179e6 0%,#6179e6 ${((workers - 1) / Math.max(1, health.cpu_count - 1)) * 100}%,#e7e9ef ${((workers - 1) / Math.max(1, health.cpu_count - 1)) * 100}%,#e7e9ef 100%)`,
                }}
                onChange={(e) => setWorkers(Number(e.target.value))}
              />
              <div className="range-labels">
                <span>1 worker</span>
                <span>{health.cpu_count} core tersedia</span>
              </div>
            </div>
            <div className="control-block chunk-control">
              <label htmlFor="chunks">Target ukuran chunk</label>
              <div className="select-wrap">
                <select id="chunks" value={chunkSize} onChange={(e) => setChunkSize(Number(e.target.value))}>
                  <option value="10000">~10.000 baris / chunk</option>
                  <option value="25000">~25.000 baris / chunk</option>
                  <option value="50000">~50.000 baris / chunk</option>
                  <option value="100000">~100.000 baris / chunk</option>
                </select>
                <ChevronDown size={16} />
              </div>
              <small className="field-note">Worker membaca byte-range langsung dari disk tanpa kirim list string lewat IPC.</small>
            </div>

            <div className="toggle-group">
              <label className="compare-toggle">
                <span className="toggle-copy">
                  <strong>Bandingkan mode sequential</strong>
                  <small>Baseline 1 proses untuk hitung speedup</small>
                </span>
                <input type="checkbox" checked={compareSeq} onChange={(e) => setCompareSeq(e.target.checked)} />
                <span className="switch" />
              </label>
              <label className="compare-toggle">
                <span className="toggle-copy">
                  <strong>Bandingkan ThreadPool (Demo GIL)</strong>
                  <small>Buktikan contention GIL pada CPU-bound regex</small>
                </span>
                <input type="checkbox" checked={compareThread} onChange={(e) => setCompareThread(e.target.checked)} />
                <span className="switch" />
              </label>
            </div>

            <div className="action-row">
              <button className="run-button" type="submit" disabled={busy}>
                <span>{loading ? <LoaderCircle className="spin" size={17} /> : <Play size={16} fill="currentColor" />}</span>
                {loading ? 'Menganalisis log...' : 'Jalankan analisis'}
                <ArrowDownToLine className="button-arrow" size={16} />
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={busy}
                onClick={runBenchmark}
                title="Uji Sequential vs ThreadPool vs ProcessPool (1..N core)"
              >
                {benchmarking ? <LoaderCircle className="spin" size={15} /> : <Gauge size={15} />}
                {benchmarking ? 'Benchmarking...' : 'Benchmark'}
              </button>
            </div>
          </section>
        </form>

        {error && (
          <div className="error-banner">
            <CircleAlert size={17} />
            {error}
            <button onClick={() => setError('')} aria-label="Tutup"><X size={15} /></button>
          </div>
        )}
        {busy && (
          <ProcessorActivity
            mode={benchmarking ? 'benchmark' : 'analyze'}
            workers={workers}
            totalCores={health.cpu_count}
            chunkSize={chunkSize}
          />
        )}

        <section className="results-section">
          <div className="section-title">
            <div>
              <div className="eyebrow"><span /> HASIL PEMROSESAN</div>
              <h2>Ringkasan analisis{cfg ? ` · ${cfg.filename}` : ''}</h2>
            </div>
            {metrics && (
              <div className="completed">
                <Check size={13} /> {metrics.suspicious_ip_count} IP MENCURIGAKAN TERDETEKSI
              </div>
            )}
          </div>

          <div className="metrics-grid">
            <MetricCard
              icon={FileText}
              label="Total baris"
              value={metrics ? format(metrics.total_lines) : '—'}
              detail={metrics ? `${metrics.total_chunks} chunk · ${format(metrics.throughput_lines_per_sec)} baris/dtk` : 'baris log diproses'}
              tone="blue"
            />
            <MetricCard
              icon={ShieldAlert}
              label="HTTP 404"
              value={metrics ? format(metrics.count_404) : '—'}
              detail="permintaan tidak ditemukan"
              tone="amber"
            />
            <MetricCard
              icon={CircleAlert}
              label="HTTP 500"
              value={metrics ? format(metrics.count_500) : '—'}
              detail="kesalahan server"
              tone="red"
            />
            <MetricCard
              icon={Clock3}
              label="Durasi paralel"
              value={metrics ? duration(metrics.duration_sec) : '—'}
              detail={cfg ? `${cfg.max_workers} worker (${metrics.unique_pids} PID) · ${format(cfg.chunk_size)}/chunk` : 'ProcessPoolExecutor'}
              tone="violet"
            />
          </div>

          <div className="results-grid">
            <article className="panel chart-panel">
              <div className="panel-heading result-heading">
                <div className="heading-icon blue"><BarChart3 size={17} /></div>
                <div>
                  <h2>{ipTab === 'error' ? 'Top 10 IP error / penyerang' : 'Top 10 total request'}</h2>
                  <p>
                    {ipTab === 'error'
                      ? 'Diurutkan berdasarkan total HTTP 404 + 500 (memisahkan CDN sehat dari penyerang)'
                      : 'Seluruh request HTTP termasuk 200 OK'}
                  </p>
                </div>
                <div className="tab-switch">
                  <button
                    type="button"
                    className={ipTab === 'error' ? 'active' : ''}
                    onClick={() => setIpTab('error')}
                  >
                    IP Error
                  </button>
                  <button
                    type="button"
                    className={ipTab === 'total' ? 'active' : ''}
                    onClick={() => setIpTab('total')}
                  >
                    Total Req
                  </button>
                </div>
              </div>

              {displayedIps.length ? (
                <>
                  <div className="chart-area">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={displayedIps} layout="vertical" margin={{ top: 4, right: 20, bottom: 0, left: 4 }}>
                        <CartesianGrid stroke="#edf0f4" horizontal={false} />
                        <XAxis type="number" tickLine={false} axisLine={false} tick={{ fill: '#939baa', fontSize: 10 }} tickFormatter={format} />
                        <YAxis type="category" dataKey="ip" width={104} tickLine={false} axisLine={false} tick={{ fill: '#536076', fontSize: 10, fontFamily: 'DM Mono, monospace' }} />
                        <Tooltip
                          formatter={(value, name) => [format(value), name]}
                          contentStyle={{ borderRadius: 9, border: '1px solid #e6e9ef', fontSize: 11 }}
                        />
                        {ipTab === 'error' ? (
                          <>
                            <Bar dataKey="error_404" stackId="err" name="HTTP 404" fill="#e0a044" barSize={15} />
                            <Bar dataKey="error_500" stackId="err" name="HTTP 500" fill="#da7068" radius={[0, 4, 4, 0]} barSize={15} />
                          </>
                        ) : (
                          <Bar dataKey="count" name="Total Request" fill="#536fe5" radius={[0, 4, 4, 0]} barSize={15} />
                        )}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>IP Address</th>
                          <th>404</th>
                          <th>500</th>
                          <th>Total Req</th>
                          <th>Error %</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedIps.map((row) => (
                          <tr key={row.ip}>
                            <td className="mono">{row.ip}</td>
                            <td>{format(row.error_404)}</td>
                            <td>{format(row.error_500)}</td>
                            <td>{format(row.count)}</td>
                            <td>{row.error_rate}%</td>
                            <td>
                              <span className={`pill ${row.is_suspicious ? 'danger' : 'safe'}`}>
                                {row.is_suspicious ? 'MENCURIGAKAN' : 'NORMAL'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="empty-chart">
                  <div>
                    <BarChart3 size={23} />
                    <span>Grafik & tabel deteksi IP akan muncul setelah analisis dijalankan.</span>
                  </div>
                </div>
              )}
            </article>

            <article className="panel comparison-panel">
              <div className="panel-heading result-heading">
                <div className="heading-icon green"><Activity size={17} /></div>
                <div>
                  <h2>Performa & perbandingan GIL</h2>
                  <p>Sequential vs ThreadPool vs ProcessPool</p>
                </div>
              </div>
              {metrics ? (
                <>
                  {result.sequential ? (
                    <div className="speedup-box">
                      <span className="speedup-label">SPEEDUP PROCESSPOOL</span>
                      <strong>{result.speedup?.toFixed(2) ?? '—'}<small>×</small></strong>
                      <span>
                        efisiensi paralel {result.efficiency_pct?.toFixed(1) ?? '—'}% · {metrics.unique_pids} OS PID aktif
                      </span>
                      <div className="speedup-icon"><Activity size={18} /></div>
                    </div>
                  ) : (
                    <div className="speedup-box muted-box">
                      <span className="speedup-label">PARALLEL WORKER AKTIF</span>
                      <strong>{metrics.unique_pids}<small> PID</small></strong>
                      <span>aktifkan perbandingan sequential untuk menghitung speedup</span>
                    </div>
                  )}

                  <div className="comparison-list">
                    {result.sequential && (
                      <div className="duration-row">
                        <span><i className="legend-dot sequential" />Sequential (1 PID)</span>
                        <b>{duration(result.sequential.duration_sec)}</b>
                      </div>
                    )}
                    {result.threadpool && (
                      <div className="duration-row">
                        <span>
                          <i className="legend-dot threadpool" />
                          ThreadPool ({result.threadpool.unique_threads}T · {result.threadpool.unique_pids} PID)
                        </span>
                        <b>
                          {duration(result.threadpool.duration_sec)}
                          {result.speedup_thread ? ` (${result.speedup_thread.toFixed(2)}×)` : ''}
                        </b>
                      </div>
                    )}
                    <div className="duration-row highlight">
                      <span>
                        <i className="legend-dot parallel" />
                        ProcessPool ({metrics.unique_pids} PID)
                      </span>
                      <b>{duration(metrics.duration_sec)}</b>
                    </div>
                  </div>

                  <div className="telemetry-mini">
                    <div>
                      <span>Ambang IP Error</span>
                      <b>≥ {format(metrics.suspicious_threshold)} err / ≥25%</b>
                    </div>
                    <div>
                      <span>Fault Tolerance</span>
                      <b>{metrics.failed_chunks} gagal · {metrics.total_retries} retry</b>
                    </div>
                    <div>
                      <span>Throughput</span>
                      <b>{format(metrics.throughput_lines_per_sec)} baris/s</b>
                    </div>
                  </div>
                  <div className="comparison-foot">
                    Warm worker pool · ThreadPool berbagi 1 PID (tertahan GIL), ProcessPool memakai PID terpisah.
                    {metrics.spawn_overhead_ms > 0 ? ` (cold spawn: ${metrics.spawn_overhead_ms} ms)` : ''}
                  </div>
                </>
              ) : (
                <div className="empty-comparison">
                  <Clock3 size={21} />
                  <span>Jalankan analisis untuk melihat speedup & bukti perbedaan ThreadPool vs ProcessPool.</span>
                </div>
              )}
            </article>
          </div>
        </section>

        <section className="results-section" id="workers">
          <div className="section-title">
            <div>
              <div className="eyebrow"><span /> BUKTI EKSEKUSI PARALEL</div>
              <h2>Telemetri worker & distribusi chunk</h2>
            </div>
            {cfg && (
              <div className="pid-badge">
                Server PID {cfg.server_pid} → {metrics.unique_pids} Worker PID
              </div>
            )}
          </div>

          <div className="panel worker-panel">
            {workerSummary.length ? (
              <div className="worker-grid">
                <div>
                  <h3 className="subhead">Distribusi beban per worker (OS PID)</h3>
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Worker</th>
                          <th>Chunk</th>
                          <th>Baris</th>
                          <th>Durasi</th>
                          <th>Porsi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workerSummary.map((w) => (
                          <tr key={w.worker_id}>
                            <td className="mono">{w.worker_id}</td>
                            <td>{w.chunks}</td>
                            <td>{format(w.lines)}</td>
                            <td>{w.duration_ms} ms</td>
                            <td className="bar-cell">
                              <div className="mini-bar">
                                <span style={{ width: `${(w.lines / maxWorkerLines) * 100}%` }} />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="pid-chips">
                    <span className="pid-label">PID aktif:</span>
                    {metrics.pid_list.map((pid) => (
                      <code key={pid} className="pid-chip">{pid}</code>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="subhead">Log penyelesaian chunk (urutan kedatangan)</h3>
                  <div className="terminal-box">
                    {metrics.chunk_logs.map((entry) => (
                      <div className="term-line" key={`${entry.chunk_id}-${entry.pid}`}>
                        <span className="term-pid">[{entry.worker_id}]</span>
                        <span>chunk #{entry.chunk_id}</span>
                        <span className="term-dim">{format(entry.lines)} baris</span>
                        <span className="term-err">{entry.count_404}/{entry.count_500}</span>
                        <span className="term-ms">{entry.duration_ms} ms</span>
                      </div>
                    ))}
                    {metrics.total_chunks > metrics.chunk_logs.length && (
                      <div className="term-more">
                        … menampilkan {metrics.chunk_logs.length} dari {metrics.total_chunks} chunk total
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="empty-worker">
                <Terminal size={20} />
                <span>Bukti PID worker dan distribusi byte-offset chunk akan tampil di sini setelah analisis berjalan.</span>
              </div>
            )}
          </div>
        </section>

        <section className="results-section" id="benchmark">
          <div className="section-title">
            <div>
              <div className="eyebrow"><span /> BENCHMARK DASHBOARD (EKSTRA KPT)</div>
              <h2>Scaling Sequential vs ThreadPool vs ProcessPool</h2>
            </div>
            {benchmark && (
              <button
                type="button"
                className="download-button"
                onClick={() => downloadJson(benchmark, `benchmark_${benchmark.filename}.json`)}
              >
                <Download size={14} /> Unduh JSON
              </button>
            )}
          </div>

          <div className="panel benchmark-panel">
            {benchmark ? (
              <>
                <div className="benchmark-banner">
                  <div>
                    <strong>Tercepat: {benchmark.best_mode}</strong>
                    <span>
                      {benchmark.filename} · {format(benchmark.total_lines)} baris · chunk ~{format(benchmark.chunk_size)} baris · {benchmark.cpu_count} CPU core
                    </span>
                  </div>
                  <span className="best-chip">{benchmark.best_speedup}× speedup</span>
                </div>

                <div className="benchmark-charts">
                  <div className="bench-chart-box">
                    <h3 className="subhead">Durasi eksekusi (detik — makin rendah makin cepat)</h3>
                    <div className="bench-area">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={benchmark.entries} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                          <CartesianGrid stroke="#edf0f4" vertical={false} />
                          <XAxis dataKey="label" tick={{ fill: '#656f82', fontSize: 9 }} tickLine={false} axisLine={false} />
                          <YAxis tick={{ fill: '#939baa', fontSize: 9 }} tickLine={false} axisLine={false} unit="s" />
                          <Tooltip formatter={(val) => [`${val}s`, 'Durasi']} contentStyle={{ borderRadius: 8, fontSize: 11 }} />
                          <Bar dataKey="duration_sec" radius={[5, 5, 0, 0]} barSize={32}>
                            {benchmark.entries.map((entry) => (
                              <Cell key={entry.key} fill={MODE_COLOR[entry.mode] || '#536fe5'} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="bench-chart-box">
                    <h3 className="subhead">Speedup (×) terhadap Sequential</h3>
                    <div className="bench-area">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={benchmark.entries} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                          <CartesianGrid stroke="#edf0f4" vertical={false} />
                          <XAxis dataKey="label" tick={{ fill: '#656f82', fontSize: 9 }} tickLine={false} axisLine={false} />
                          <YAxis tick={{ fill: '#939baa', fontSize: 9 }} tickLine={false} axisLine={false} unit="×" />
                          <ReferenceLine y={1} stroke="#d0d6e2" strokeDasharray="4 4" />
                          <Tooltip formatter={(val) => [`${val}×`, 'Speedup']} contentStyle={{ borderRadius: 8, fontSize: 11 }} />
                          <Bar dataKey="speedup" radius={[5, 5, 0, 0]} barSize={32}>
                            {benchmark.entries.map((entry) => (
                              <Cell key={entry.key} fill={MODE_COLOR[entry.mode] || '#536fe5'} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Mode</th>
                        <th>Worker</th>
                        <th>PID Unik</th>
                        <th>Thread Unik</th>
                        <th>Durasi</th>
                        <th>Speedup</th>
                        <th>Efisiensi</th>
                        <th>Throughput</th>
                      </tr>
                    </thead>
                    <tbody>
                      {benchmark.entries.map((e) => (
                        <tr key={e.key}>
                          <td>
                            <span className="mode-tag">
                              <i className={`legend-dot ${e.mode}`} />
                              {e.label}
                            </span>
                          </td>
                          <td>{e.workers}</td>
                          <td className="mono">{e.unique_pids}</td>
                          <td className="mono">{e.unique_threads}</td>
                          <td className="mono">{duration(e.duration_sec)}</td>
                          <td className="mono"><b>{e.speedup}×</b></td>
                          <td>{e.efficiency_pct}%</td>
                          <td>{format(e.throughput_lines_per_sec)} baris/s</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="empty-worker">
                <Gauge size={20} />
                <span>Klik tombol <b>Benchmark</b> pada panel konfigurasi untuk menguji Sequential, ThreadPool (GIL), dan ProcessPool (1–{health.cpu_count} worker).</span>
              </div>
            )}
          </div>
        </section>

        <footer className="footer">
          <span>LOGSCOPE <i>·</i> TIM 4 KPT 2026 (IMAD · BHILAL · ANASTASYA · DHIAUDDIN)</span>
          <span>SPLIT <b>→</b> MAP <b>→</b> REDUCE <b>→</b> INSIGHT</span>
        </footer>
      </main>
    </div>
  )
}
