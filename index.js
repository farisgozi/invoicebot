const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    Browsers,
    proto,
    generateWAMessageFromContent
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const { Boom } = require("@hapi/boom");
const fs = require("fs");
const { createInvoicePDF } = require("./pdfGenerator");

const logger = pino({ level: "silent" });

// ─── Session State Machine ───────────────────────────────────
// IDLE → INPUT_NAME → INPUT_PRODUCT → INPUT_QTY → INPUT_PRICE → CONFIRM
//                        ↑______________________________|  (tambah produk)
const sessions = new Map();

function getSession(jid) {
    return sessions.get(jid) || { state: "IDLE", data: {} };
}

function setSession(jid, state, extraData = {}) {
    const current = sessions.get(jid) || { data: {} };
    sessions.set(jid, { state, data: { ...current.data, ...extraData } });
}

function clearSession(jid) {
    sessions.delete(jid);
}

// ─── Bot Startup ─────────────────────────────────────────────
async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState("auth_info_baileys");
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        logger,
        printQRInTerminal: true,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        browser: Browsers.windows('Safari'),
        markOnlineOnConnect: true,
        patchMessageBeforeSending: (message) => {
            const needsPatch = !!(
                message.buttonsMessage ||
                message.templateMessage ||
                message.listMessage
            );
            if (needsPatch) {
                message = {
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: {
                                deviceListMetadataVersion: 2,
                                deviceListMetadata: {},
                            },
                            ...message,
                        },
                    },
                };
            }
            return message;
        },
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === "close") {
            const reason = new Boom(lastDisconnect?.error)?.output.statusCode;
            console.log(`Koneksi terputus (${reason}). Reconnecting...`);
            if (reason === DisconnectReason.loggedOut) {
                console.log("Logged out. Hapus auth_info_baileys dan jalankan ulang.");
            } else {
                startBot();
            }
        } else if (connection === "open") {
            console.log("\n╔══════════════════════════════════════╗");
            console.log("║   ALIEFYA INVOICE BOT - CONNECTED    ║");
            console.log(`║   User: ${sock.user.id.split(':')[0].padEnd(28)}║`);
            console.log("╚══════════════════════════════════════╝\n");
        }
    });

    sock.ev.on("messages.upsert", async (m) => {
        try {
            if (m.type !== "notify") return;
            const msg = m.messages[0];
            if (!msg.message) return;

            const jid = msg.key.remoteJid;
            const body = extractText(msg);
            const buttonResponse = extractButtonResponse(msg);
            const senderName = msg.pushName || "Pelanggan";

            await handleMessage(sock, jid, body, buttonResponse, senderName);
        } catch (err) {
            console.error("Error:", err);
        }
    });
}

// ─── Extractors ──────────────────────────────────────────────
function extractText(msg) {
    return (
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        msg.message.buttonsResponseMessage?.selectedDisplayText ||
        msg.message.listResponseMessage?.title ||
        ""
    ).trim();
}

function extractButtonResponse(msg) {
    if (msg.message?.buttonsResponseMessage?.selectedButtonId)
        return msg.message.buttonsResponseMessage.selectedButtonId;
    if (msg.message?.listResponseMessage?.singleSelectReply?.selectedRowId)
        return msg.message.listResponseMessage.singleSelectReply.selectedRowId;
    if (msg.message?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const p = JSON.parse(msg.message.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            return p.id || "";
        } catch { return ""; }
    }
    return "";
}

// ─── Main Handler ────────────────────────────────────────────
async function handleMessage(sock, jid, body, buttonResponse, senderName) {
    const session = getSession(jid);
    const input = buttonResponse || body;
    const inputLower = input.toLowerCase().trim();

    // Global cancel dari state manapun
    if (inputLower === "batal" || inputLower === "cancel") {
        if (session.state !== "IDLE") {
            clearSession(jid);
            return await sock.sendMessage(jid, { text: "❌ Invoice dibatalkan." });
        }
    }

    switch (session.state) {
        case "IDLE":
            if (["halo", "menu", "invoice", "hi", "hai"].includes(inputLower) || inputLower.startsWith("#invoice")) {
                return await stepAskName(sock, jid, senderName);
            }
            break;
        case "INPUT_NAME":
            return await handleName(sock, jid, body);
        case "INPUT_PRODUCT":
            return await handleProduct(sock, jid, body);
        case "INPUT_QTY":
            return await handleQty(sock, jid, body);
        case "INPUT_PRICE":
            return await handlePrice(sock, jid, body);
        case "CONFIRM":
            return await handleConfirm(sock, jid, input);
    }
}

// ─── Step 1: Nama Pelanggan ──────────────────────────────────
async function stepAskName(sock, jid, senderName) {
    setSession(jid, "INPUT_NAME", { senderName, items: [] });
    await sock.sendMessage(jid, {
        text: `👋 Halo *${senderName}*!\n\nMari buat invoice baru.\n\n👤 *Masukkan nama pelanggan:*\n_Contoh: Budi Santoso_\n\n_Ketik "batal" untuk membatalkan_`
    });
}

// ─── Step 2: Nama Produk ─────────────────────────────────────
async function stepAskProduct(sock, jid, itemNum) {
    setSession(jid, "INPUT_PRODUCT");
    await sock.sendMessage(jid, {
        text: `📦 *Produk #${itemNum} — Nama produk:*\n_Contoh: Kaos Custom Cotton Combed 30s_`
    });
}

// ─── Handlers ────────────────────────────────────────────────
async function handleName(sock, jid, body) {
    if (!body || body.length < 2) {
        return await sock.sendMessage(jid, { text: "⚠️ Nama terlalu pendek. Coba lagi." });
    }
    setSession(jid, "INPUT_PRODUCT", { name: body, items: [] });
    await sock.sendMessage(jid, {
        text: `✅ Pelanggan: *${body}*\n\n📦 *Masukkan nama produk:*\n_Contoh: Kaos Custom Cotton Combed 30s_`
    });
}

async function handleProduct(sock, jid, body) {
    if (!body || body.length < 2) {
        return await sock.sendMessage(jid, { text: "⚠️ Nama produk terlalu pendek. Coba lagi." });
    }
    setSession(jid, "INPUT_QTY", { _currentProduct: body });
    await sock.sendMessage(jid, {
        text: `📦 Produk: *${body}*\n\n🔢 *Masukkan jumlah (pcs):*\n_Contoh: 50_`
    });
}

async function handleQty(sock, jid, body) {
    const qty = parseInt(body, 10);
    if (isNaN(qty) || qty <= 0) {
        return await sock.sendMessage(jid, { text: "⚠️ Jumlah harus angka positif.\n_Contoh: 50_" });
    }
    setSession(jid, "INPUT_PRICE", { _currentQty: qty });
    await sock.sendMessage(jid, {
        text: `🔢 Jumlah: *${qty} pcs*\n\n💰 *Masukkan harga satuan (angka saja):*\n_Contoh: 65000_`
    });
}

async function handlePrice(sock, jid, body) {
    const price = parseInt(body.replace(/[.,\s]/g, ""), 10);
    if (isNaN(price) || price <= 0) {
        return await sock.sendMessage(jid, { text: "⚠️ Harga harus angka positif.\n_Contoh: 65000_" });
    }

    const session = getSession(jid);
    const newItem = {
        product: session.data._currentProduct,
        qty: session.data._currentQty,
        price: price,
        subtotal: session.data._currentQty * price
    };

    // Tambahkan ke items array
    const items = [...(session.data.items || []), newItem];
    setSession(jid, "CONFIRM", { items, _currentProduct: undefined, _currentQty: undefined });

    await sendConfirmation(sock, jid);
}

// ─── Confirmation ────────────────────────────────────────────
async function sendConfirmation(sock, jid) {
    const session = getSession(jid);
    const d = session.data;
    const grandTotal = d.items.reduce((sum, it) => sum + it.subtotal, 0);

    let text = `📋 *PREVIEW INVOICE*\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `👤 Pelanggan: *${d.name}*\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

    d.items.forEach((item, i) => {
        text += `*#${i + 1} ${item.product}*\n`;
        text += `    ${item.qty} pcs × Rp ${item.price.toLocaleString()} = *Rp ${item.subtotal.toLocaleString()}*\n\n`;
    });

    text += `━━━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `💵 *GRAND TOTAL: Rp ${grandTotal.toLocaleString()}*\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    text += `Balas:\n`;
    text += `*1.* ➕ Tambah Produk\n`;
    text += `*2.* ✅ Buat Invoice\n`;
    text += `*3.* ❌ Batalkan\n`;

    // Try interactive buttons
    try {
        await sendConfirmButtons(sock, jid, d, grandTotal);
    } catch (e) {
        console.log("Buttons fallback:", e.message);
    }

    await sock.sendMessage(jid, { text });
}

async function sendConfirmButtons(sock, jid, data, grandTotal) {
    let bodyText = `📋 Preview Invoice\n\n👤 ${data.name}\n`;
    data.items.forEach((item, i) => {
        bodyText += `#${i + 1} ${item.product}: ${item.qty} × Rp ${item.price.toLocaleString()}\n`;
    });
    bodyText += `\n💵 Total: Rp ${grandTotal.toLocaleString()}`;

    const interactiveMsg = proto.Message.InteractiveMessage.create({
        body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
        footer: proto.Message.InteractiveMessage.Footer.create({ text: "Aliefya Konveksi" }),
        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
            buttons: [
                {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({ display_text: "➕ Tambah Produk", id: "act_add" })
                },
                {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({ display_text: "✅ Buat Invoice", id: "act_create" })
                },
                {
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({ display_text: "❌ Batalkan", id: "act_cancel" })
                }
            ]
        })
    });

    const message = generateWAMessageFromContent(jid, {
        viewOnceMessage: {
            message: {
                messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                interactiveMessage: interactiveMsg
            }
        }
    }, {});

    await sock.relayMessage(jid, message.message, { messageId: message.key.id });
}

async function handleConfirm(sock, jid, input) {
    const inputLower = input.toLowerCase().trim();

    const isAdd = inputLower === "act_add" || inputLower === "1" || inputLower.includes("tambah");
    const isCreate = inputLower === "act_create" || inputLower === "2" || inputLower.includes("buat");
    const isCancel = inputLower === "act_cancel" || inputLower === "3" || inputLower.includes("batal");

    if (isCancel) {
        clearSession(jid);
        return await sock.sendMessage(jid, { text: "❌ Invoice dibatalkan." });
    }

    if (isAdd) {
        const session = getSession(jid);
        const itemNum = (session.data.items?.length || 0) + 1;
        setSession(jid, "INPUT_PRODUCT");
        return await sock.sendMessage(jid, {
            text: `➕ *Tambah Produk #${itemNum}*\n\n📦 *Masukkan nama produk:*\n_Contoh: Hoodie Fleece 320gsm_`
        });
    }

    if (isCreate) {
        const session = getSession(jid);
        const d = session.data;
        clearSession(jid);

        await sock.sendMessage(jid, { text: "⏳ Membuat invoice PDF..." });

        try {
            const invoiceData = {
                invoiceId: `INV-${Date.now().toString().slice(-6)}`,
                date: new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }),
                customer: d.name,
                items: d.items,
                grandTotal: d.items.reduce((sum, it) => sum + it.subtotal, 0)
            };

            const pdfPath = await createInvoicePDF(invoiceData);

            let summary = `✅ *INVOICE DIBUAT*\n`;
            summary += `━━━━━━━━━━━━━━━━━━━━━━━\n`;
            summary += `🆔 ${invoiceData.invoiceId}\n`;
            summary += `📅 ${invoiceData.date}\n`;
            summary += `👤 ${invoiceData.customer}\n`;
            summary += `📦 ${invoiceData.items.length} produk\n`;
            summary += `💵 *Total: Rp ${invoiceData.grandTotal.toLocaleString()}*\n`;
            summary += `━━━━━━━━━━━━━━━━━━━━━━━\n`;

            await sock.sendMessage(jid, { text: summary });

            await sock.sendMessage(jid, {
                document: fs.readFileSync(pdfPath),
                mimetype: "application/pdf",
                fileName: `Invoice_${invoiceData.invoiceId}.pdf`,
                caption: "📎 File invoice terlampir. Terima kasih!"
            });

            fs.unlinkSync(pdfPath);
            await sock.sendMessage(jid, { text: "💡 Ketik *invoice* untuk buat invoice baru." });
        } catch (err) {
            console.error("PDF error:", err);
            await sock.sendMessage(jid, { text: "❌ Gagal membuat PDF. Coba lagi." });
        }
        return;
    }

    await sock.sendMessage(jid, { text: "⚠️ Balas *1* (Tambah), *2* (Buat), atau *3* (Batal)." });
}

// ─── Start ───────────────────────────────────────────────────
startBot().catch(err => console.error("Error starting bot:", err));
