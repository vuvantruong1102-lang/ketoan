// Đọc sao kê ngân hàng TECHCOMBANK (chỉ file Excel .xlsx/.xls).
// Đọc trực tiếp bằng code, nhận diện cột theo TÊN CỘT trong dòng tiêu đề
// (không dùng AI). Nếu Techcombank đổi tiêu đề chút ít vẫn dò được nhờ
// so khớp từ khóa.
//
// Trả về danh sách dòng chuẩn hóa (giữ nguyên interface cũ):
//   { tx_date (YYYY-MM-DD), tx_time (HH:MM:SS|''), tx_at (ISO|null),
//     counterparty, description, direction ('in'|'out'), amount, error? }

import * as XLSX from 'xlsx'

// --- Cấu hình nhận diện cột theo tên (từ khóa, không phân biệt hoa/thường/dấu) ---
// Mỗi field map tới danh sách từ khóa; cột nào chứa 1 trong các từ khóa thì khớp.
const COLUMN_KEYS = {
  requesting_date: ['ngay kh thuc hien', 'requesting date'],
  tx_date: ['ngay giao dich', 'transaction date'],
  counterparty: ['ten tai khoan doi ung', "remitter's account name", 'beneficiary'],
  description: ['dien giai', 'description'],
  debit: ['no/debit', 'no / debit', 'debit', 'ghi no'],
  credit: ['co/credit', 'co / credit', 'credit', 'ghi co'],
}

// Bỏ dấu tiếng Việt + chuẩn hóa khoảng trắng để so khớp từ khóa.
function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
}

// Tìm dòng tiêu đề: dòng đầu tiên có cả cột "diễn giải" và ("nợ" hoặc "có").
// Trả về { headerRow, map } với map[field] = chỉ số cột (0-based).
function findHeader(rows) {
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].map(norm)
    const map = {}
    for (const [field, keys] of Object.entries(COLUMN_KEYS)) {
      const idx = cells.findIndex((c) => c && keys.some((k) => c.includes(k)))
      if (idx >= 0) map[field] = idx
    }
    // Dòng tiêu đề hợp lệ phải có diễn giải + ít nhất một trong nợ/có + một cột ngày.
    const hasDesc = map.description != null
    const hasAmt = map.debit != null || map.credit != null
    const hasDate = map.tx_date != null || map.requesting_date != null
    if (hasDesc && hasAmt && hasDate) return { headerRow: i, map }
  }
  return null
}

// Chuyển giá trị ô ngày (có thể là chuỗi 'YYYY-MM-DD[ HH:MM:SS]' hoặc Date/serial)
// thành { date: 'YYYY-MM-DD', time: 'HH:MM:SS'|'' }.
function parseDateCell(v) {
  if (v == null || v === '') return { date: '', time: '' }

  // Date object (khi SheetJS đọc với cellDates)
  if (v instanceof Date && !isNaN(v)) {
    const p = (n) => String(n).padStart(2, '0')
    const date = `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`
    const hasTime = v.getHours() || v.getMinutes() || v.getSeconds()
    const time = hasTime ? `${p(v.getHours())}:${p(v.getMinutes())}:${p(v.getSeconds())}` : ''
    return { date, time }
  }

  const s = String(v).trim()
  // '2026-12-07 15:03:45' hoặc '2026-12-07T15:03:45' hoặc '2026-12-07'
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) {
    const date = `${m[1]}-${m[2]}-${m[3]}`
    const time = m[4] ? `${m[4]}:${m[5]}:${m[6] || '00'}` : ''
    return { date, time }
  }
  // 'DD/MM/YYYY HH:MM:SS' (phòng khi Techcombank đổi định dạng)
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) {
    const date = `${m[3]}-${m[2]}-${m[1]}`
    const time = m[4] ? `${m[4]}:${m[5]}:${m[6] || '00'}` : ''
    return { date, time }
  }
  return { date: '', time: '' }
}

// Chuyển ô số tiền (số hoặc chuỗi '1.234.567,89' / '-398130000') thành number dương.
// Trả về 0 nếu không có giá trị.
function parseAmount(v) {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return Math.abs(v)
  let s = String(v).trim().replace(/[^\d.,-]/g, '')
  if (!s) return 0
  // Nếu có cả '.' và ',' -> dấu '.' là phân cách nghìn, ',' là thập phân (VN).
  if (s.includes('.') && s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (s.includes(',')) {
    // chỉ có ',' -> coi là phân cách nghìn (số tiền VND thường không có thập phân)
    s = s.replace(/,/g, '')
  }
  const n = Number(s)
  return isNaN(n) ? 0 : Math.abs(n)
}

// Chuẩn hóa một dòng dữ liệu thành record kết quả.
function buildRow(rowArr, map) {
  const get = (field) => (map[field] != null ? rowArr[map[field]] : undefined)

  // Ưu tiên ngày giao dịch cho tx_date; lấy giờ từ ngày KH thực hiện.
  const txDateCell = parseDateCell(get('tx_date'))
  const reqCell = parseDateCell(get('requesting_date'))
  const date = txDateCell.date || reqCell.date
  const time = reqCell.time || txDateCell.time
  const tx_at = date ? `${date}T${time || '00:00:00'}` : null

  const debit = parseAmount(get('debit'))
  const credit = parseAmount(get('credit'))

  let direction, amount
  if (debit > 0) {
    direction = 'out'
    amount = debit
  } else if (credit > 0) {
    direction = 'in'
    amount = credit
  } else {
    direction = 'in'
    amount = 0
  }

  const counterparty = String(get('counterparty') ?? '').trim()
  const description = String(get('description') ?? '').trim()

  return {
    tx_date: date,
    tx_time: time || '',
    tx_at,
    counterparty,
    description,
    direction,
    amount,
    error: (!date || !(amount > 0)) ? 'thiếu ngày hoặc số tiền' : null,
  }
}

// Đọc toàn bộ sheet đầu tiên thành mảng mảng (mỗi ô giữ nguyên kiểu).
function sheetToMatrix(file, buf) {
  const wb = XLSX.read(buf, { type: 'array', cellDates: true })
  const ws = wb.Sheets[wb.SheetNames[0]]
  if (!ws) throw new Error('File không có dữ liệu.')
  // header:1 -> mảng mảng; defval:'' để các ô trống thành chuỗi rỗng.
  return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, blankrows: false })
}

export async function readStatementExcel(file) {
  const buf = await file.arrayBuffer()
  const rows = sheetToMatrix(file, buf)

  const found = findHeader(rows)
  if (!found) {
    throw new Error(
      'Không tìm thấy dòng tiêu đề sao kê (cần các cột Diễn giải, Nợ/Có, Ngày giao dịch). ' +
      'Hãy kiểm tra đây có đúng là file sao kê Techcombank không.'
    )
  }
  const { headerRow, map } = found

  const out = []
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = buildRow(rows[i], map)
    // Chỉ giữ dòng có ngày + số tiền (tự loại footer, dòng tổng, dòng trống).
    if (!r.tx_date || !(r.amount > 0)) continue
    out.push(r)
  }
  return out
}

export async function readStatementFile(file) {
  const lower = (file.name || '').toLowerCase()
  if (/\.(xlsx|xls)$/.test(lower)) return readStatementExcel(file)
  throw new Error('Chỉ nhận file Excel sao kê Techcombank (.xlsx/.xls).')
}
