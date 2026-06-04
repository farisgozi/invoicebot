const { jsPDF } = require("jspdf");
const fs = require("fs");
const path = require("path");

async function createInvoicePDF(data) {
    const doc = new jsPDF("p", "mm", "a4");
    const PW = 210;
    const PH = 297;
    const ML = 20;
    const MR = 20;
    const RIGHT = PW - MR;
    const CW = RIGHT - ML;

    const items = data.items || [{ product: data.product, qty: data.qty, price: data.price, subtotal: data.total }];
    const grandTotal = data.grandTotal || data.total || items.reduce((s, i) => s + i.subtotal, 0);

    let y = 25;

    // ───────────────────────────────────────────────────
    //  TOP: Company Info (left) + Invoice Label (right)
    // ───────────────────────────────────────────────────
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(25, 25, 25);
    doc.text("Aliefya Konveksi", ML, y);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text("Jl. As-Syafi'iyah No. 08, Bekasi", ML, y + 6);
    doc.text("WhatsApp: +62 822-4973-5760", ML, y + 10.5);
    doc.text("Email: info@aliefya.com", ML, y + 15);

    // Right side — invoice label
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(25, 25, 25);

    const rCol1 = RIGHT - 42;
    const rCol2 = RIGHT;

    doc.text("Invoice No.", rCol1, y, { align: "left" });
    doc.text(data.invoiceId, rCol2, y, { align: "right" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text("Tanggal", rCol1, y + 6, { align: "left" });
    doc.setTextColor(25, 25, 25);
    doc.text(data.date, rCol2, y + 6, { align: "right" });

    y += 24;

    // Thin divider
    doc.setDrawColor(220, 220, 220);
    doc.setLineWidth(0.3);
    doc.line(ML, y, RIGHT, y);

    y += 10;

    // ───────────────────────────────────────────────────
    //  BILL TO
    // ───────────────────────────────────────────────────
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(150, 150, 150);
    doc.text("Tagihan Kepada:", ML, y);

    y += 5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(25, 25, 25);
    doc.text(data.customer, ML, y);

    y += 12;

    // ───────────────────────────────────────────────────
    //  ITEMS TABLE
    // ───────────────────────────────────────────────────
    //
    //  Layout: clean horizontal lines only, no vertical borders,
    //  no colored header — just bold text + a bottom border.
    //
    const colX = {
        product: ML,
        qty: ML + 100,
        price: ML + 120,
        sub: RIGHT
    };

    // Header
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);

    doc.text("DESKRIPSI", colX.product, y);
    doc.text("QTY", colX.qty, y, { align: "right" });
    doc.text("HARGA", colX.price + 15, y, { align: "right" });
    doc.text("JUMLAH", colX.sub, y, { align: "right" });

    y += 3;
    doc.setDrawColor(25, 25, 25);
    doc.setLineWidth(0.4);
    doc.line(ML, y, RIGHT, y);

    y += 7;

    // Rows
    doc.setFontSize(8.5);
    items.forEach((item, i) => {
        doc.setFont("helvetica", "normal");
        doc.setTextColor(35, 35, 35);
        doc.text(truncate(item.product, 50), colX.product, y);

        doc.setTextColor(60, 60, 60);
        doc.text(String(item.qty), colX.qty, y, { align: "right" });
        doc.text(fmtNum(item.price), colX.price + 15, y, { align: "right" });

        doc.setFont("helvetica", "bold");
        doc.setTextColor(25, 25, 25);
        doc.text(fmtNum(item.subtotal), colX.sub, y, { align: "right" });

        y += 4;
        doc.setDrawColor(230, 230, 230);
        doc.setLineWidth(0.15);
        doc.line(ML, y, RIGHT, y);

        y += 7;
    });

    y += 2;

    // ───────────────────────────────────────────────────
    //  TOTALS — right-aligned, clean
    // ───────────────────────────────────────────────────
    const tLabelX = RIGHT - 55;
    const tValueX = RIGHT;

    // Subtotal
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 100, 100);
    doc.text("Subtotal", tLabelX, y, { align: "left" });
    doc.setTextColor(25, 25, 25);
    doc.text(fmtRp(grandTotal), tValueX, y, { align: "right" });

    y += 6.5;

    // Tax
    doc.setTextColor(100, 100, 100);
    doc.text("Pajak", tLabelX, y, { align: "left" });
    doc.setTextColor(25, 25, 25);
    doc.text("Rp 0", tValueX, y, { align: "right" });

    y += 5;

    // Divider before total
    doc.setDrawColor(25, 25, 25);
    doc.setLineWidth(0.4);
    doc.line(tLabelX, y, RIGHT, y);

    y += 7;

    // Total
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(25, 25, 25);
    doc.text("Total", tLabelX, y, { align: "left" });
    doc.text(fmtRp(grandTotal), tValueX, y, { align: "right" });

    y += 20;

    // ───────────────────────────────────────────────────
    //  PAYMENT DETAILS
    // ───────────────────────────────────────────────────
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(25, 25, 25);
    doc.text("Pembayaran", ML, y);

    y += 5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(80, 80, 80);
    doc.text("Transfer ke salah satu rekening berikut:", ML, y);

    y += 6;
    doc.setFontSize(7.5);
    doc.setTextColor(35, 35, 35);

    const banks = [
        ["Bank BCA", "6282431277", "a.n. Egha Risda Fauziah"],
        ["QRIS", "Minta QR by Whatsapp", ""],
    ];

    banks.forEach(([bank, rek, nama]) => {
        doc.setFont("helvetica", "bold");
        doc.text(bank, ML, y);
        doc.setFont("helvetica", "normal");
        doc.text(`  —  ${rek}  —  ${nama}`, ML + doc.getTextWidth(bank), y);
        y += 5;
    });

    y += 8;

    // ───────────────────────────────────────────────────
    //  NOTES
    // ───────────────────────────────────────────────────
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(25, 25, 25);
    doc.text("Catatan", ML, y);

    y += 5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 100, 100);

    const notes = [
        "Barang yang sudah diproduksi tidak dapat dibatalkan atau dikembalikan.",
        "Estimasi pengerjaan 7–14 hari kerja setelah DP diterima.",
        "Invoice ini sah sebagai bukti pemesanan.",
    ];
    notes.forEach(n => {
        doc.text("•  " + n, ML, y);
        y += 4.5;
    });

    y += 6;

    // ───────────────────────────────────────────────────
    //  SIGNATURE
    // ───────────────────────────────────────────────────
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text("Hormat kami,", RIGHT - 45, y);

    y += 16;
    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.2);
    doc.line(RIGHT - 45, y, RIGHT, y);

    y += 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(25, 25, 25);
    doc.text("Aliefya Konveksi", RIGHT - 45, y);

    // ───────────────────────────────────────────────────
    //  FOOTER — subtle, no bar
    // ───────────────────────────────────────────────────
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6);
    doc.setTextColor(180, 180, 180);
    doc.text("Aliefya Konveksi  •  aliefya.com  •  Terima kasih atas kepercayaan Anda.", PW / 2, PH - 10, { align: "center" });

    // ── Save ──────────────────────────────────────────
    const fileName = `invoice_${data.invoiceId}.pdf`;
    const filePath = path.join(__dirname, fileName);
    fs.writeFileSync(filePath, Buffer.from(doc.output("arraybuffer")));
    return filePath;
}

function fmtNum(n) {
    return n.toLocaleString("id-ID");
}

function fmtRp(n) {
    return "Rp " + n.toLocaleString("id-ID");
}

function truncate(str, max) {
    return str.length > max ? str.substring(0, max - 2) + ".." : str;
}

module.exports = { createInvoicePDF };
