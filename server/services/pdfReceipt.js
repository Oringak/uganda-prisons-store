const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit');

const LOGO_PATH = path.join(__dirname, '..', '..', 'public', 'images', 'prisonslogo-1.png');

function formatUgx(val) {
  return `UGX ${Number(val || 0).toLocaleString('en-UG')}`;
}

function formatDateStr(iso) {
  if (!iso) return new Date().toLocaleString('en-UG');
  try {
    return new Date(iso).toLocaleString('en-UG', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

function streamPaymentReceiptPdf(res, receipt, storeSettings = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 44 });
  const filename = `${receipt.receipt_number}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  const maroon = '#9E1B4D';
  const blue = '#164785';
  const gold = '#E5B82A';
  const dark = '#141619';
  const muted = '#5B6270';
  const green = '#15803D';

  // Top Header Banner
  doc.rect(0, 0, doc.page.width, 108).fill(maroon);
  doc.rect(0, 108, doc.page.width, 5).fill(gold);

  if (fs.existsSync(LOGO_PATH)) {
    try {
      doc.circle(72, 54, 30).fill('#FFFFFF');
      doc.image(LOGO_PATH, 46, 28, { width: 52, height: 52 });
    } catch {
      // logo optional
    }
  }

  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(17)
    .text('UGANDA PRISONS SERVICE', 114, 28);
  doc
    .fillColor('#FDE68A')
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .text('OFFICIAL DIGITAL SHOPPING STORE — VERIFIED PAYMENT RECEIPT', 114, 51);
  doc
    .fillColor('#F5DCE6')
    .font('Helvetica')
    .fontSize(8.5)
    .text(
      `Directorate of Production & Industries  |  Tel: ${storeSettings.support_phone || '+256 394 915 409'}  |  ${storeSettings.support_email || 'sales@prisons.go.ug'}`,
      114,
      70
    );

  // PAID Verification Pill
  doc.roundedRect(445, 28, 106, 30, 6).fill(green);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text('PAID', 445, 37, { width: 106, align: 'center' });
  doc
    .fillColor('#FDE68A')
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .text(receipt.receipt_number, 425, 66, { width: 126, align: 'right' });

  // Receipt Metadata Card
  let y = 132;
  doc.roundedRect(44, y, doc.page.width - 88, 134, 8).fillAndStroke('#F8F9FB', '#E2E6EE');

  doc.fillColor(maroon).font('Helvetica-Bold').fontSize(10).text('RECEIPT INFORMATION', 60, y + 14);
  doc.fillColor(blue).font('Helvetica-Bold').fontSize(10).text('CUSTOMER & FULFILLMENT', 310, y + 14);

  const leftRows = [
    ['Receipt Number:', receipt.receipt_number],
    ['Order Number:', receipt.order_reference],
    ['Payment Date:', formatDateStr(receipt.issued_at)],
    ['Payment Method:', receipt.payment_method],
    ['Provider Ref:', receipt.provider_ref || 'Verified'],
  ];

  let ly = y + 34;
  for (const [k, v] of leftRows) {
    doc.fillColor(muted).font('Helvetica-Bold').fontSize(8.5).text(k, 60, ly, { width: 90 });
    doc.fillColor(dark).font('Helvetica').fontSize(8.5).text(String(v || '—'), 150, ly, { width: 150 });
    ly += 17;
  }

  const rightRows = [
    ['Customer Name:', receipt.customer_name],
    ['Phone Number:', receipt.customer_phone],
    ['Email:', receipt.customer_email || '—'],
    ['Verified By:', receipt.issued_by || 'Automated Payment Gateway'],
    ['Fulfillment:', receipt.delivery_summary || 'UPS Store Order'],
  ];

  let ry = y + 34;
  for (const [k, v] of rightRows) {
    doc.fillColor(muted).font('Helvetica-Bold').fontSize(8.5).text(k, 310, ry, { width: 82 });
    doc.fillColor(dark).font('Helvetica').fontSize(8.5).text(String(v || '—'), 392, ry, { width: 150 });
    ry += 17;
  }

  // Items Table
  y = 286;
  doc.fillColor(dark).font('Helvetica-Bold').fontSize(11).text('PURCHASED ITEMS', 44, y);
  y += 18;

  // Table header
  doc.rect(44, y, doc.page.width - 88, 24).fill(dark);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5);
  doc.text('#', 54, y + 7, { width: 24 });
  doc.text('PRODUCT DESCRIPTION', 78, y + 7, { width: 230 });
  doc.text('QTY', 314, y + 7, { width: 42, align: 'center' });
  doc.text('UNIT PRICE', 362, y + 7, { width: 90, align: 'right' });
  doc.text('LINE TOTAL', 456, y + 7, { width: 86, align: 'right' });
  y += 24;

  let items = [];
  try {
    items = Array.isArray(receipt.items) ? receipt.items : JSON.parse(receipt.items_json || '[]');
  } catch {
    items = [];
  }

  items.forEach((it, idx) => {
    const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8F9FB';
    doc.rect(44, y, doc.page.width - 88, 26).fill(bg);
    doc.fillColor(dark).font('Helvetica').fontSize(8.5);
    doc.text(String(idx + 1), 54, y + 8, { width: 24 });
    doc.font('Helvetica-Bold').text(String(it.name || 'UPS Product'), 78, y + 8, { width: 230, ellipsis: true });
    doc.font('Helvetica').text(String(it.quantity || 1), 314, y + 8, { width: 42, align: 'center' });
    doc.text(formatUgx(it.price_ugx), 362, y + 8, { width: 90, align: 'right' });
    doc.font('Helvetica-Bold').text(formatUgx(it.line_total_ugx), 456, y + 8, { width: 86, align: 'right' });
    doc.moveTo(44, y + 26).lineTo(doc.page.width - 44, y + 26).strokeColor('#E5E7EB').lineWidth(0.5).stroke();
    y += 26;
  });

  // Totals Summary Box
  y += 14;
  const boxX = 320;
  const boxW = doc.page.width - 44 - boxX;
  doc.roundedRect(boxX, y, boxW, 88, 8).fillAndStroke('#FDF2F6', '#F0B6CB');

  doc.fillColor(muted).font('Helvetica').fontSize(9).text('Product Subtotal', boxX + 14, y + 12);
  doc.fillColor(dark).font('Helvetica-Bold').fontSize(9).text(formatUgx(receipt.subtotal_ugx || receipt.amount_paid_ugx), boxX + 14, y + 12, { width: boxW - 28, align: 'right' });

  doc.fillColor(muted).font('Helvetica').fontSize(9).text('Delivery Charge', boxX + 14, y + 30);
  doc.fillColor(green).font('Helvetica-Bold').fontSize(9).text(Number(receipt.delivery_fee_ugx || 0) === 0 ? 'UGX 0 (FREE)' : formatUgx(receipt.delivery_fee_ugx), boxX + 14, y + 30, { width: boxW - 28, align: 'right' });

  doc.moveTo(boxX + 12, y + 48).lineTo(boxX + boxW - 12, y + 48).strokeColor('#E5B82A').lineWidth(1).stroke();

  doc.fillColor(maroon).font('Helvetica-Bold').fontSize(11).text('AMOUNT PAID', boxX + 14, y + 58);
  doc.fillColor(maroon).font('Helvetica-Bold').fontSize(13).text(formatUgx(receipt.amount_paid_ugx), boxX + 14, y + 56, { width: boxW - 28, align: 'right' });

  // Verified Status Banner
  y += 108;
  doc.roundedRect(44, y, doc.page.width - 88, 52, 8).fill('#ECFDF5');
  doc.fillColor(green).font('Helvetica-Bold').fontSize(11.5).text('PAYMENT SUCCESSFUL — VERIFIED ELECTRONIC RECEIPT', 60, y + 12);
  doc
    .fillColor('#166534')
    .font('Helvetica')
    .fontSize(8.5)
    .text(
      `Thank you for supporting Uganda Prisons Service Production & Rehabilitation Industries. Verify anytime using Receipt ${receipt.receipt_number}.`,
      60,
      y + 30,
      { width: doc.page.width - 120 }
    );

  // Footer
  const footerY = doc.page.height - 62;
  doc.moveTo(44, footerY).lineTo(doc.page.width - 44, footerY).strokeColor('#D1D5DB').lineWidth(0.6).stroke();
  doc
    .fillColor(muted)
    .font('Helvetica')
    .fontSize(7.8)
    .text(
      'Official Electronic Receipt — Uganda Prisons Service Products Store (UPS Market) | https://uganda-prisons-store.netlify.app',
      44,
      footerY + 10,
      { width: doc.page.width - 88, align: 'center' }
    );
  doc
    .fillColor(muted)
    .font('Helvetica')
    .fontSize(7.5)
    .text(
      'Developed by CPL Warder Oringa Walter Kisembo | Whatsapp: +256394915409 | Email: oringawalterkisembo@gmail.com',
      44,
      footerY + 24,
      { width: doc.page.width - 88, align: 'center' }
    );

  doc.end();
}

function streamFinancialReportPdf(res, report, storeSettings = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const filename = `UPS-Market-Financial-Report-${report.periodLabel || 'summary'}-${new Date().toISOString().slice(0, 10)}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  const maroon = '#9E1B4D';
  const blue = '#164785';
  const gold = '#E5B82A';
  const dark = '#141619';
  const muted = '#5B6270';
  const green = '#15803D';

  doc.rect(0, 0, doc.page.width, 92).fill(maroon);
  doc.rect(0, 92, doc.page.width, 4).fill(gold);
  if (fs.existsSync(LOGO_PATH)) {
    try {
      doc.circle(64, 46, 24).fill('#FFFFFF');
      doc.image(LOGO_PATH, 43, 25, { width: 42, height: 42 });
    } catch {
      // optional
    }
  }

  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(15).text('UGANDA PRISONS SERVICE — FINANCIAL SALES REPORT', 100, 24);
  doc
    .fillColor('#FDE68A')
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .text(`Period: ${report.periodTitle}  |  Generated: ${formatDateStr(new Date().toISOString())}`, 100, 46);
  doc
    .fillColor('#F5DCE6')
    .font('Helvetica')
    .fontSize(8)
    .text('Collected Revenue Only (Pending & Failed payments strictly excluded from revenue totals)', 100, 64);

  // KPI Grid
  let y = 112;
  const kpis = [
    ['Revenue Collected', formatUgx(report.summary.revenueCollected), green],
    ['Orders Paid', String(report.summary.ordersPaid), blue],
    ['Receipts Issued', String(report.summary.receiptsGenerated), maroon],
    ['Pending / Failed', `${report.summary.pendingPayments} / ${report.summary.failedPayments}`, '#B45309'],
    ['Refunds / Cancelled', formatUgx(report.summary.totalRefunds), '#B91C1C'],
  ];

  const cardW = (doc.page.width - 80 - 24) / 5;
  kpis.forEach(([label, val, col], idx) => {
    const x = 40 + idx * (cardW + 6);
    doc.roundedRect(x, y, cardW, 52, 6).fillAndStroke('#F8F9FB', '#E2E6EE');
    doc.fillColor(muted).font('Helvetica-Bold').fontSize(7.2).text(label.toUpperCase(), x + 6, y + 8, { width: cardW - 12 });
    doc.fillColor(col).font('Helvetica-Bold').fontSize(9.5).text(val, x + 6, y + 26, { width: cardW - 12 });
  });

  // Sales by Payment Method
  y += 70;
  doc.fillColor(dark).font('Helvetica-Bold').fontSize(10.5).text('SALES BY PAYMENT METHOD (VERIFIED COLLECTIONS)', 40, y);
  y += 16;

  const methods = [
    ['MTN Mobile Money (MoMo)', report.byMethod.mtn_momo || 0, '#D97706'],
    ['Airtel Money', report.byMethod.airtel_money || 0, '#DC2626'],
    ['Bank Transfer (UPS Account)', report.byMethod.bank_transfer || 0, blue],
    ['Cash / Pay on Delivery', report.byMethod.cash_on_delivery || 0, green],
  ];
  const maxMethod = Math.max(1, ...methods.map((m) => Number(m[1])));

  for (const [label, amt, col] of methods) {
    doc.fillColor(dark).font('Helvetica-Bold').fontSize(8.5).text(label, 40, y + 3, { width: 170 });
    const barX = 215;
    const barMaxW = 210;
    const w = Math.max(4, Math.round((Number(amt) / maxMethod) * barMaxW));
    doc.roundedRect(barX, y + 2, barMaxW, 12, 3).fill('#EEF0F4');
    doc.roundedRect(barX, y + 2, w, 12, 3).fill(col);
    doc.fillColor(dark).font('Helvetica-Bold').fontSize(8.5).text(formatUgx(amt), 435, y + 3, { width: 120, align: 'right' });
    y += 20;
  }

  // Top Products Performance
  if (report.productPerformance && report.productPerformance.length > 0) {
    y += 12;
    doc.fillColor(dark).font('Helvetica-Bold').fontSize(10.5).text('TOP PRODUCT SALES PERFORMANCE', 40, y);
    y += 16;
    doc.rect(40, y, doc.page.width - 80, 20).fill(dark);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
    doc.text('PRODUCT', 48, y + 6, { width: 250 });
    doc.text('CATEGORY', 302, y + 6, { width: 85 });
    doc.text('UNITS SOLD', 390, y + 6, { width: 65, align: 'center' });
    doc.text('VERIFIED SALES', 460, y + 6, { width: 90, align: 'right' });
    y += 20;

    report.productPerformance.slice(0, 8).forEach((p, idx) => {
      doc.rect(40, y, doc.page.width - 80, 19).fill(idx % 2 === 0 ? '#FFFFFF' : '#F8F9FB');
      doc.fillColor(dark).font('Helvetica').fontSize(8);
      doc.text(p.product_name, 48, y + 5, { width: 250, ellipsis: true });
      doc.text(p.category || 'UPS', 302, y + 5, { width: 85 });
      doc.text(String(p.units_sold), 390, y + 5, { width: 65, align: 'center' });
      doc.font('Helvetica-Bold').text(formatUgx(p.revenue_ugx), 460, y + 5, { width: 90, align: 'right' });
      y += 19;
    });
  }

  // Recent Verified Receipts / Transactions
  y += 16;
  if (y > 620) {
    doc.addPage();
    y = 44;
  }
  doc.fillColor(dark).font('Helvetica-Bold').fontSize(10.5).text('VERIFIED PAYMENT TRANSACTIONS & RECEIPTS', 40, y);
  y += 16;

  doc.rect(40, y, doc.page.width - 80, 20).fill(maroon);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.8);
  doc.text('DATE', 46, y + 6, { width: 64 });
  doc.text('RECEIPT / ORDER', 112, y + 6, { width: 118 });
  doc.text('CUSTOMER', 234, y + 6, { width: 110 });
  doc.text('METHOD', 348, y + 6, { width: 95 });
  doc.text('AMOUNT', 448, y + 6, { width: 100, align: 'right' });
  y += 20;

  (report.recentReceipts || []).slice(0, 22).forEach((r, idx) => {
    if (y > 760) {
      doc.addPage();
      y = 44;
    }
    doc.rect(40, y, doc.page.width - 80, 19).fill(idx % 2 === 0 ? '#FFFFFF' : '#F8F9FB');
    doc.fillColor(dark).font('Helvetica').fontSize(7.6);
    doc.text(String(r.issued_at || '').slice(0, 10), 46, y + 5, { width: 64 });
    doc.font('Helvetica-Bold').text(`${r.receipt_number}`, 112, y + 5, { width: 118 });
    doc.font('Helvetica').text(r.customer_name || '—', 234, y + 5, { width: 110, ellipsis: true });
    doc.text(r.payment_method || '—', 348, y + 5, { width: 95, ellipsis: true });
    doc.font('Helvetica-Bold').fillColor(green).text(formatUgx(r.amount_paid_ugx), 448, y + 5, { width: 100, align: 'right' });
    y += 19;
  });

  // Footer
  const footerY = doc.page.height - 44;
  doc
    .fillColor(muted)
    .font('Helvetica')
    .fontSize(7.5)
    .text(
      `Uganda Prisons Service Products Store — Automated Financial Management System | ${storeSettings.support_phone || '+256 394 915 409'}`,
      40,
      footerY,
      { width: doc.page.width - 80, align: 'center' }
    );

  doc.end();
}

module.exports = {
  streamPaymentReceiptPdf,
  streamFinancialReportPdf,
};
