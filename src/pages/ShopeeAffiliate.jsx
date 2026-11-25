import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Panel, Alert, Empty, Loading } from '../components/ui'
import { vnd, dmy } from '../lib/format'

const today = () => new Date().toISOString().slice(0, 10)

export default function ShopeeAffiliate() {
  const [rows, setRows] = useState(null)        // bảng 1: hoa hồng hàng ngày
  const [recs, setRecs] = useState(null)        // bảng 2: đối soát
  const [err, setErr] = useState('')
  // lọc danh sách hoa hồng hàng ngày theo khoảng
  const [searchRange, setSearchRange] = useState({ from: '', to: '' })
  // dòng đối soát đang sửa (object) hoặc null
  const [editing, setEditing] = useState(null)

  // form bảng 1
  const [f1, setF1] = useState({ tx_date: today(), amount: '', payment_code: '' })
  // form bảng 2 (đối soát)
  const [f3, setF3] = useState({
    reconcile_date: today(), period_from: '', period_to: '',
    shopee_amount: '', shopee_amount_vat: '',
  })

  async function load() {
    setErr('')
    const [{ data: a, error: e1 }, { data: r, error: e2 }] = await Promise.all([
      supabase.from('shopee_affiliate').select('*')
        .order('tx_date', { ascending: false }).order('id', { ascending: false }),
      supabase.from('shopee_reconcile').select('*')
        .order('reconcile_date', { ascending: false }).order('id', { ascending: false }),
    ])
    if (e1 || e2) setErr((e1 || e2).message)
    setRows(a || [])
    setRecs(r || [])
  }
  useEffect(() => { load() }, [])

  // ---- Bảng 1: thêm hoa hồng ngày ----
  async function addDaily() {
    setErr('')
    if (!f1.tx_date || !(Number(f1.amount) >= 0) || f1.amount === '') {
      setErr('Nhập ngày và số tiền hợp lệ.'); return
    }
    const { error } = await supabase.from('shopee_affiliate').insert({
      tx_date: f1.tx_date,
      amount: Number(f1.amount),
      payment_code: f1.payment_code.trim() || null,
    })
    if (error) { setErr(error.message); return }
    setF1({ tx_date: f1.tx_date, amount: '', payment_code: f1.payment_code }) // giữ ngày + mã cho nhập liên tục
    load()
  }
  async function delDaily(r) {
    if (!confirm(`Xóa hoa hồng ngày ${dmy(r.tx_date)}?`)) return
    await supabase.from('shopee_affiliate').delete().eq('id', r.id)
    load()
  }

  // tổng hoa hồng từ đầu đến nay
  const grandTotal = useMemo(
    () => (rows || []).reduce((s, r) => s + Number(r.amount), 0), [rows])

  // lọc danh sách hoa hồng hàng ngày theo khoảng ngày
  const filteredRows = useMemo(() => {
    const { from, to } = searchRange
    if (!from && !to) return rows || []
    return (rows || []).filter((r) =>
      (!from || r.tx_date >= from) && (!to || r.tx_date <= to))
  }, [rows, searchRange])

  // ---- Bảng 2: đối soát ----
  function sumInRange(from, to) {
    if (!from || !to) return 0
    return (rows || []).reduce((s, r) =>
      (r.tx_date >= from && r.tx_date <= to) ? s + Number(r.amount) : s, 0)
  }
  // tổng tự nhập theo khoảng đang nhập ở form (xem trước)
  const f3MyTotal = sumInRange(f3.period_from, f3.period_to)
  const f3Diff = f3MyTotal - Number(f3.shopee_amount || 0)

  async function addReconcile() {
    setErr('')
    if (!f3.period_from || !f3.period_to) { setErr('Chọn khoảng thời gian đối soát.'); return }
    if (f3.period_to < f3.period_from) { setErr('“Đến ngày” phải sau “Từ ngày”.'); return }
    if (f3.shopee_amount === '') { setErr('Nhập số tiền Shopee đối soát.'); return }
    const { error } = await supabase.from('shopee_reconcile').insert({
      reconcile_date: f3.reconcile_date,
      period_from: f3.period_from,
      period_to: f3.period_to,
      shopee_amount: Number(f3.shopee_amount),
      shopee_amount_vat: f3.shopee_amount_vat === '' ? null : Number(f3.shopee_amount_vat),
      status: 'unpaid',
    })
    if (error) { setErr(error.message); return }
    setF3({
      reconcile_date: today(), period_from: '', period_to: '',
      shopee_amount: '', shopee_amount_vat: '',
    })
    load()
  }

  // cập nhật nhanh 1 trường của dòng đối soát (trạng thái / ngày thanh toán)
  async function patchReconcile(id, patch) {
    setErr('')
    // cập nhật lạc quan trên UI
    setRecs((list) => (list || []).map((x) => (x.id === id ? { ...x, ...patch } : x)))
    const { error } = await supabase.from('shopee_reconcile').update(patch).eq('id', id)
    if (error) { setErr(error.message); load() }
  }

  // lưu dòng đang sửa (modal/inline toàn bộ)
  async function saveEditing() {
    setErr('')
    const e = editing
    if (!e.period_from || !e.period_to) { setErr('Chọn khoảng thời gian đối soát.'); return }
    if (e.period_to < e.period_from) { setErr('“Đến ngày” phải sau “Từ ngày”.'); return }
    const { error } = await supabase.from('shopee_reconcile').update({
      reconcile_date: e.reconcile_date,
      period_from: e.period_from,
      period_to: e.period_to,
      shopee_amount: e.shopee_amount === '' || e.shopee_amount == null ? 0 : Number(e.shopee_amount),
      shopee_amount_vat: e.shopee_amount_vat === '' || e.shopee_amount_vat == null ? null : Number(e.shopee_amount_vat),
      status: e.status || 'unpaid',
      paid_date: e.paid_date || null,
    }).eq('id', e.id)
    if (error) { setErr(error.message); return }
    setEditing(null)
    load()
  }

  async function delReconcile(r) {
    if (!confirm('Xóa dòng đối soát này?')) return
    await supabase.from('shopee_reconcile').delete().eq('id', r.id)
    if (editing && editing.id === r.id) setEditing(null)
    load()
  }

  const loading = rows === null || recs === null

  return (
    <div className="full-bleed">
      <div className="page-head">
        <div>
          <h1>Đối soát Shopee Affiliate</h1>
          <div className="sub">Theo dõi hoa hồng affiliate hàng ngày và đối soát với số Shopee chi trả. Panel độc lập.</div>
        </div>
      </div>

      <Alert>{err}</Alert>

      {loading ? <Loading /> : (
        <div className="shopee-cols">
          {/* ---------- CỘT 1 · HOA HỒNG HÀNG NGÀY ---------- */}
          <Panel title="1 · Hoa hồng hàng ngày">
            {/* tổng hoa hồng từ đầu đến nay (chuyển từ cột 2 cũ sang) */}
            <div className="alert" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
              Tổng hoa hồng đã nhận (từ đầu): <b>{vnd(grandTotal)}</b>
            </div>

            <div className="field">
              <label>Ngày</label>
              <input type="date" value={f1.tx_date}
                onChange={(e) => setF1({ ...f1, tx_date: e.target.value })} />
            </div>
            <div className="field">
              <label>Số tiền hoa hồng</label>
              <input type="number" step="any" min="0" value={f1.amount}
                onChange={(e) => setF1({ ...f1, amount: e.target.value })} />
            </div>
            <div className="field">
              <label>Mã thanh toán</label>
              <input placeholder="VD: PAY0001" value={f1.payment_code}
                onChange={(e) => setF1({ ...f1, payment_code: e.target.value })} />
            </div>
            <button className="btn accent sm" style={{ width: '100%' }} onClick={addDaily}>
              + Thêm ngày
            </button>

            {/* lọc danh sách theo khoảng ngày */}
            <div className="row c2" style={{ marginTop: 14 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Tìm từ ngày</label>
                <input type="date" value={searchRange.from}
                  onChange={(e) => setSearchRange({ ...searchRange, from: e.target.value })} />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>Đến ngày</label>
                <input type="date" value={searchRange.to}
                  onChange={(e) => setSearchRange({ ...searchRange, to: e.target.value })} />
              </div>
            </div>

            <table className="grid" style={{ marginTop: 14 }}>
              <thead>
                <tr><th>Ngày</th><th className="num">Số tiền</th><th>Mã</th><th style={{ width: 28 }}></th></tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr><td colSpan={4}><Empty>Chưa có dữ liệu.</Empty></td></tr>
                ) : filteredRows.map((r) => (
                  <tr key={r.id}>
                    <td>{dmy(r.tx_date)}</td>
                    <td className="num">{vnd(r.amount)}</td>
                    <td>{r.payment_code || <span className="muted">—</span>}</td>
                    <td><button className="icon-btn del" onClick={() => delDaily(r)}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          {/* ---------- CỘT 2 · ĐỐI SOÁT VỚI SHOPEE ---------- */}
          <Panel title="2 · Đối soát với Shopee">
            <div className="field">
              <label>Ngày đối soát</label>
              <input type="date" value={f3.reconcile_date}
                onChange={(e) => setF3({ ...f3, reconcile_date: e.target.value })} />
            </div>
            <div className="row c2">
              <div className="field">
                <label>Từ ngày</label>
                <input type="date" value={f3.period_from}
                  onChange={(e) => setF3({ ...f3, period_from: e.target.value })} />
              </div>
              <div className="field">
                <label>Đến ngày</label>
                <input type="date" value={f3.period_to}
                  onChange={(e) => setF3({ ...f3, period_to: e.target.value })} />
              </div>
            </div>
            <div className="row c2">
              <div className="field">
                <label>Số tiền Shopee đối soát</label>
                <input type="number" step="any" value={f3.shopee_amount}
                  onChange={(e) => setF3({ ...f3, shopee_amount: e.target.value })} />
              </div>
              <div className="field">
                <label>Shopee TT cả VAT</label>
                <input type="number" step="any" placeholder="Số tiền Shopee thanh toán gồm VAT"
                  value={f3.shopee_amount_vat}
                  onChange={(e) => setF3({ ...f3, shopee_amount_vat: e.target.value })} />
              </div>
            </div>

            {/* xem trước chênh lệch trước khi lưu */}
            {f3.period_from && f3.period_to && (
              <div className="alert" style={{
                background: '#f7f9fb', color: 'var(--ink)', fontSize: 13,
              }}>
                Tổng bạn đã nhập trong khoảng: <b>{vnd(f3MyTotal)}</b><br />
                Chênh lệch: <b className={f3Diff === 0 ? 'pos' : 'neg'}>
                  {f3Diff > 0 ? '+' : ''}{vnd(f3Diff)}
                </b>
                {f3Diff !== 0 && <span className="muted"> (dương = bạn nhập nhiều hơn Shopee)</span>}
              </div>
            )}

            <button className="btn accent sm" style={{ width: '100%' }} onClick={addReconcile}>
              + Lưu đối soát
            </button>

            <table className="grid" style={{ marginTop: 14 }}>
              <thead>
                <tr>
                  <th>Ngày ĐS</th><th>Khoảng</th>
                  <th className="num">Hoa hồng</th>
                  <th className="num">Shopee TT</th>
                  <th className="num">Chênh</th>
                  <th className="num">Shopee TT cả VAT</th>
                  <th>Trạng thái</th>
                  <th>Ngày thanh toán</th>
                  <th style={{ width: 56 }}></th>
                </tr>
              </thead>
              <tbody>
                {recs.length === 0 ? (
                  <tr><td colSpan={9}><Empty>Chưa có đối soát.</Empty></td></tr>
                ) : recs.map((r) => {
                  const my = sumInRange(r.period_from, r.period_to)  // hoa hồng theo khoảng
                  const diff = my - Number(r.shopee_amount)
                  return (
                    <tr key={r.id}>
                      <td>{dmy(r.reconcile_date)}</td>
                      <td style={{ fontSize: 12 }}>{dmy(r.period_from)}<br />→ {dmy(r.period_to)}</td>
                      <td className="num">{vnd(my)}</td>
                      <td className="num">{vnd(r.shopee_amount)}</td>
                      <td className="num">
                        <span className={diff === 0 ? 'pos' : 'neg'}>
                          {diff > 0 ? '+' : ''}{vnd(diff)}
                        </span>
                      </td>
                      <td className="num">
                        {r.shopee_amount_vat == null
                          ? <span className="muted">—</span>
                          : vnd(r.shopee_amount_vat)}
                      </td>
                      <td>
                        <select className="cell-input"
                          value={r.status || 'unpaid'}
                          onChange={(e) => patchReconcile(r.id, { status: e.target.value })}>
                          <option value="unpaid">Chưa thanh toán</option>
                          <option value="paid">Đã thanh toán</option>
                        </select>
                      </td>
                      <td>
                        <input type="date" className="cell-input"
                          value={r.paid_date ? String(r.paid_date).slice(0, 10) : ''}
                          onChange={(e) => patchReconcile(r.id, { paid_date: e.target.value || null })} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="icon-btn" title="Sửa" onClick={() => setEditing({
                          ...r,
                          shopee_amount: r.shopee_amount ?? '',
                          shopee_amount_vat: r.shopee_amount_vat ?? '',
                          paid_date: r.paid_date ? String(r.paid_date).slice(0, 10) : '',
                        })}>✎</button>
                        <button className="icon-btn del" title="Xóa" onClick={() => delReconcile(r)}>✕</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {/* ---------- MODAL SỬA DÒNG ĐỐI SOÁT ---------- */}
      {editing && (
        <div className="modal-bg" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(ev) => ev.stopPropagation()}>
            <div className="modal-head">
              <h2>Sửa dòng đối soát</h2>
              <button className="icon-btn" onClick={() => setEditing(null)}>✕</button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Ngày đối soát</label>
                <input type="date" value={editing.reconcile_date || ''}
                  onChange={(e) => setEditing({ ...editing, reconcile_date: e.target.value })} />
              </div>
              <div className="row c2">
                <div className="field">
                  <label>Từ ngày</label>
                  <input type="date" value={editing.period_from || ''}
                    onChange={(e) => setEditing({ ...editing, period_from: e.target.value })} />
                </div>
                <div className="field">
                  <label>Đến ngày</label>
                  <input type="date" value={editing.period_to || ''}
                    onChange={(e) => setEditing({ ...editing, period_to: e.target.value })} />
                </div>
              </div>
              <div className="row c2">
                <div className="field">
                  <label>Số tiền Shopee đối soát</label>
                  <input type="number" step="any" value={editing.shopee_amount}
                    onChange={(e) => setEditing({ ...editing, shopee_amount: e.target.value })} />
                </div>
                <div className="field">
                  <label>Shopee TT cả VAT</label>
                  <input type="number" step="any" value={editing.shopee_amount_vat}
                    onChange={(e) => setEditing({ ...editing, shopee_amount_vat: e.target.value })} />
                </div>
              </div>
              <div className="row c2">
                <div className="field">
                  <label>Trạng thái</label>
                  <select value={editing.status || 'unpaid'}
                    onChange={(e) => setEditing({ ...editing, status: e.target.value })}>
                    <option value="unpaid">Chưa thanh toán</option>
                    <option value="paid">Đã thanh toán</option>
                  </select>
                </div>
                <div className="field">
                  <label>Ngày thanh toán</label>
                  <input type="date" value={editing.paid_date || ''}
                    onChange={(e) => setEditing({ ...editing, paid_date: e.target.value })} />
                </div>
              </div>
            </div>
            <div className="modal-foot">
              <button className="btn ghost" onClick={() => setEditing(null)}>Hủy</button>
              <button className="btn accent" onClick={saveEditing}>Lưu</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
