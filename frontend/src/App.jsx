import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowDownToLine, BarChart3, Check, ChevronDown, CircleAlert, Clock3, Cpu, FileText, LoaderCircle, Play, Server, ShieldAlert, Upload, X } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const API = '/api'
const format = (n) => new Intl.NumberFormat('id-ID').format(n ?? 0)
const duration = (n) => `${Number(n ?? 0).toFixed(3)}s`

function MetricCard({ icon: Icon, label, value, detail, tone }) {
  return <article className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={18} /></div><div className="metric-copy"><p>{label}</p><strong>{value}</strong><span>{detail}</span></div></article>
}

export default function App() {
  const [health, setHealth] = useState({ cpu_count: 1 })
  const [samples, setSamples] = useState([])
  const [sample, setSample] = useState('')
  const [file, setFile] = useState(null)
  const [dragging, setDragging] = useState(false)
  const [workers, setWorkers] = useState(2)
  const [chunkSize, setChunkSize] = useState(50000)
  const [compare, setCompare] = useState(true)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const inputRef = useRef(null)

  useEffect(() => {
    Promise.all([fetch(`${API}/health`).then(r => r.json()), fetch(`${API}/sample-logs`).then(r => r.json())])
      .then(([h, s]) => { setHealth(h); setWorkers(Math.min(4, h.cpu_count)); setSamples(s.files || []) })
      .catch(() => setError('Backend tidak terhubung. Jalankan Flask pada port 5000.'))
  }, [])

  const chooseFile = (next) => {
    if (!next) return
    if (!/\.(log|txt)$/i.test(next.name)) { setError('Pilih file dengan ekstensi .log atau .txt.'); return }
    setFile(next); setSample(''); setError(''); setResult(null)
  }

  async function runAnalysis(event) {
    event.preventDefault()
    if (!file && !sample) { setError('Unggah file log atau pilih sample terlebih dahulu.'); return }
    const body = new FormData()
    if (file) body.append('file', file)
    else body.append('sample_filename', sample)
    body.append('chunk_size', String(chunkSize)); body.append('max_workers', String(workers))
    body.append('compare_sequential', String(compare))
    setLoading(true); setError(''); setResult(null)
    try {
      const response = await fetch(`${API}/analyze`, { method: 'POST', body })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Analisis gagal.')
      setResult(payload)
    } catch (err) { setError(err.message || 'Gagal menghubungi backend.') }
    finally { setLoading(false) }
  }

  const metrics = result?.parallel
  const top = metrics?.top_10_ips || []

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#top"><span className="brand-mark"><Activity size={19} /></span><span>log<span className="brand-accent">scope</span><small>SERVER INTELLIGENCE</small></span></a>
      <div className="side-label">WORKSPACE</div><a className="nav-item active" href="#dashboard"><BarChart3 size={17} />Dashboard</a><a className="nav-item" href="#analysis"><FileText size={17} />Analisis log</a>
      <div className="sidebar-bottom"><div className="status-dot" /><div><b>API tersambung</b><small>{health.cpu_count} CPU core tersedia</small></div><span className="online-dot" /></div>
      <div className="side-foot">KOMPUTASI PARALEL<br /><span>PROJECT · 2026</span></div>
    </aside>

    <main id="top" className="main-content">
      <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <b>Dashboard</b></div><div className="topbar-right"><span className="live-pill"><i /> SYSTEM ONLINE</span><div className="avatar">DK</div></div></header>
      <section className="page-heading" id="dashboard"><div><div className="eyebrow"><span /> SERVER LOG ANALYTICS</div><h1>Analisis log server</h1><p>Temukan pola trafik dan anomali server dengan pemrosesan paralel.</p></div><div className="date-chip"><Clock3 size={15} /> REAL-TIME ANALYSIS</div></section>

      <form className="workspace-grid" onSubmit={runAnalysis} id="analysis">
        <section className="panel source-panel">
          <div className="panel-heading"><div className="heading-icon blue"><Server size={17} /></div><div><h2>Sumber data</h2><p>Pilih file log yang ingin dianalisis</p></div><span className="step-tag">01</span></div>
          <div className={`dropzone ${dragging ? 'dragging' : ''} ${file ? 'has-file' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); chooseFile(e.dataTransfer.files[0]) }} onClick={() => inputRef.current?.click()} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && inputRef.current?.click()}>
            <input ref={inputRef} type="file" accept=".log,.txt" hidden onChange={e => chooseFile(e.target.files[0])} />
            <div className="upload-symbol">{file ? <FileText size={20} /> : <Upload size={20} />}</div>
            {file ? <><strong>{file.name}</strong><span>{(file.size / 1024 / 1024).toFixed(2)} MB · Siap dianalisis</span><button type="button" className="remove-file" onClick={e => { e.stopPropagation(); setFile(null) }}><X size={14} /></button></> : <><strong>Tarik file ke sini</strong><span>atau <em>telusuri perangkat</em></span><small>FORMAT .LOG / .TXT · MAKS 256 MB</small></>}
          </div>
          <div className="divider"><span>ATAU PILIH SAMPLE</span></div>
          <label className="field-label" htmlFor="sample">Sample log tersedia</label>
          <div className="select-wrap"><select id="sample" value={sample} onChange={e => { setSample(e.target.value); setFile(null); setResult(null) }}><option value="">Pilih file sample...</option>{samples.map(item => <option key={item.filename} value={item.filename}>{item.filename} · {(item.size_bytes / 1024 / 1024).toFixed(1)} MB</option>)}</select><ChevronDown size={16} /></div>
          {!samples.length && <div className="sample-hint">Belum ada sample. Jalankan <code>python backend/generator.py</code> untuk membuatnya.</div>}
        </section>

        <section className="panel config-panel">
          <div className="panel-heading"><div className="heading-icon violet"><Cpu size={17} /></div><div><h2>Konfigurasi proses</h2><p>Atur parameter komputasi paralel</p></div><span className="step-tag">02</span></div>
          <div className="control-block"><div className="control-top"><label htmlFor="workers">Jumlah worker</label><span className="value-chip">{workers} <small>PROSES</small></span></div><input id="workers" className="range-input" type="range" min="1" max={health.cpu_count} value={workers} style={{ background: `linear-gradient(to right,#6179e6 0%,#6179e6 ${(workers - 1) / Math.max(1, health.cpu_count - 1) * 100}%,#e7e9ef ${(workers - 1) / Math.max(1, health.cpu_count - 1) * 100}%,#e7e9ef 100%)` }} onChange={e => setWorkers(Number(e.target.value))} /><div className="range-labels"><span>1 worker</span><span>{health.cpu_count} core tersedia</span></div></div>
          <div className="control-block chunk-control"><label htmlFor="chunks">Ukuran chunk</label><div className="select-wrap"><select id="chunks" value={chunkSize} onChange={e => setChunkSize(Number(e.target.value))}><option value="10000">10.000 baris</option><option value="25000">25.000 baris</option><option value="50000">50.000 baris</option><option value="100000">100.000 baris</option></select><ChevronDown size={16} /></div><small className="field-note">Baris log yang dikirim ke setiap worker dalam satu tugas.</small></div>
          <label className="compare-toggle"><span className="toggle-copy"><strong>Bandingkan mode sequential</strong><small>Ukur peningkatan performa paralel</small></span><input type="checkbox" checked={compare} onChange={e => setCompare(e.target.checked)} /><span className="switch" /></label>
          <button className="run-button" type="submit" disabled={loading}><span>{loading ? <LoaderCircle className="spin" size={17} /> : <Play size={16} fill="currentColor" />}</span>{loading ? 'Menganalisis log...' : 'Jalankan analisis'}<ArrowDownToLine className="button-arrow" size={16} /></button>
        </section>
      </form>

      {error && <div className="error-banner"><CircleAlert size={17} />{error}<button onClick={() => setError('')} aria-label="Tutup"><X size={15} /></button></div>}
      {loading && <div className="loading-note"><LoaderCircle className="spin" size={17} /> Memproses chunk log pada {workers} worker. File besar mungkin memerlukan waktu beberapa saat.</div>}

      <section className="results-section"><div className="section-title"><div><div className="eyebrow"><span /> HASIL PEMROSESAN</div><h2>Ringkasan analisis</h2></div>{metrics && <div className="completed"><Check size={13} /> ANALISIS SELESAI</div>}</div>
        <div className="metrics-grid">
          <MetricCard icon={FileText} label="Total baris" value={metrics ? format(metrics.total_lines) : '—'} detail="baris log diproses" tone="blue" />
          <MetricCard icon={ShieldAlert} label="HTTP 404" value={metrics ? format(metrics.count_404) : '—'} detail="permintaan tidak ditemukan" tone="amber" />
          <MetricCard icon={CircleAlert} label="HTTP 500" value={metrics ? format(metrics.count_500) : '—'} detail="kesalahan server" tone="red" />
          <MetricCard icon={Clock3} label="Durasi paralel" value={metrics ? duration(metrics.duration_sec) : '—'} detail={`${workers} worker · ${format(chunkSize)} baris/chunk`} tone="violet" />
        </div>

        <div className="results-grid"><article className="panel chart-panel"><div className="panel-heading result-heading"><div className="heading-icon blue"><BarChart3 size={17} /></div><div><h2>Top 10 IP addresses</h2><p>Alamat dengan frekuensi request tertinggi</p></div><span className="subtle-tag">REQUESTS</span></div>{top.length ? <div className="chart-area"><ResponsiveContainer width="100%" height="100%"><BarChart data={top} layout="vertical" margin={{ top: 4, right: 20, bottom: 0, left: 4 }}><CartesianGrid stroke="#edf0f4" horizontal={false} /><XAxis type="number" tickLine={false} axisLine={false} tick={{ fill: '#939baa', fontSize: 10 }} tickFormatter={format} /><YAxis type="category" dataKey="ip" width={100} tickLine={false} axisLine={false} tick={{ fill: '#536076', fontSize: 11, fontFamily: 'monospace' }} /><Tooltip formatter={(value) => [format(value), 'Request']} contentStyle={{ borderRadius: 9, border: '1px solid #e6e9ef', fontSize: 12 }} /><Bar dataKey="count" fill="#536fe5" radius={[0, 5, 5, 0]} barSize={16} /></BarChart></ResponsiveContainer></div> : <div className="empty-chart"><div><BarChart3 size={23} /><span>Grafik akan muncul setelah analisis dijalankan.</span></div></div>}</article>
          <article className="panel comparison-panel"><div className="panel-heading result-heading"><div className="heading-icon green"><Activity size={17} /></div><div><h2>Performa proses</h2><p>Sequential dibandingkan paralel</p></div></div>{result?.sequential ? <><div className="speedup-box"><span className="speedup-label">SPEEDUP</span><strong>{result.speedup?.toFixed(2) ?? '—'}<small>×</small></strong><span>percepatan pemrosesan</span><div className="speedup-icon"><Activity size={17} /></div></div><div className="duration-row"><span><i className="legend-dot sequential" />Sequential</span><b>{duration(result.sequential.duration_sec)}</b></div><div className="duration-row"><span><i className="legend-dot parallel" />Paralel · {workers} worker</span><b>{duration(metrics.duration_sec)}</b></div><div className="comparison-foot">Berdasarkan waktu eksekusi aktual</div></> : <div className="empty-comparison"><Clock3 size={21} /><span>Aktifkan perbandingan sequential untuk melihat speedup.</span></div>}</article></div>
      </section>
      <footer className="footer"><span>LOGSCOPE <i>·</i> KPT PROJECT</span><span>MAP <b>→</b> REDUCE <b>→</b> INSIGHT</span></footer>
    </main>
  </div>
}
