    const makeWASocket = require("@whiskeysockets/baileys").default;
    const { 
        default: XeonBotIncConnect, 
        delay, 
        PHONENUMBER_MCC, 
        makeCacheableSignalKeyStore, 
        useMultiFileAuthState, 
        DisconnectReason, 
        fetchLatestBaileysVersion, 
        generateForwardMessageContent, 
        prepareWAMessageMedia, 
        generateWAMessageFromContent, 
        generateMessageID, 
        downloadContentFromMessage, 
        makeInMemoryStore, 
        jidDecode, 
        proto, 
        Browsers 
    } = require("@whiskeysockets/baileys");
    const pino = require("pino");
    const { Boom } = require('@hapi/boom');
    const fs = require('fs');
    const FileType = require('file-type');
    const path = require('path');
    const axios = require('axios');
    const PhoneNumber = require('awesome-phonenumber');
    const express = require('express');
    const app = express();
    const port = process.env.SERVER_PORT || 6753;
    const studentsPath = path.join(__dirname, 'students.json');

    const { smsg } = require('./hand.js');
    const myfunc = require('./lib/myfunc.js');
    const { imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./lib/exif.js');
    const playdl = require('play-dl')


    // Store Configuration
    const store = makeInMemoryStore({ logger: pino().child({ level: 'silent', stream: 'store' }) });
    store.readFromFile('./baileys_store.json');
    setInterval(() => {
        store.writeToFile('./baileys_store.json');
    }, 10000);

    const msgRetryCounterCache = new Map();

    function loadStudents() {
        try {
            const raw = fs.readFileSync(studentsPath, 'utf-8');
            const data = JSON.parse(raw);
            return Array.isArray(data) ? data : [];
        } catch (error) {
            console.error('Gagal membaca students.json:', error.message);
            return [];
        }
    }

    async function startBot() {
        const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
        const { version } = await fetchLatestBaileysVersion();
        bot = makeWASocket({
            logger: pino({ level: 'silent' }),
            printQRInTerminal: true,
            browser: Browsers.windows('Safari'),
            version,
            patchMessageBeforeSending: (message) => {
                const requiresPatch = !!(
                    message.buttonsMessage ||
                    message.templateMessage ||
                    message.listMessage
                );
                if (requiresPatch) {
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
            auth: { 
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" }).child({ level: "fatal" }))
            },
            getMessage: async (key) => {
                if (store) {
                    const msg = await store.loadMessage(key.remoteJid, key.id)
                    return msg.message || undefined
                }
                return {
                    conversation: "Goji Bot Here!"
                }
            },
            msgRetryCounterCache,
            defaultQueryTimeoutMs: undefined
        });
        
        store.bind(bot.ev);

        // Handle connection updates
        
        bot.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect } = update;
            if (connection === 'close') {
                let reason = new Boom(lastDisconnect?.error)?.output.statusCode;
                switch (reason) {
                    case DisconnectReason.badSession:
                        console.log(`Bad Session File, Please Delete Session and Scan Again`);
                        bot.logout();
                        break;
                    case DisconnectReason.connectionClosed:
                        console.log("Connection closed, reconnecting....");
                        startBot();
                        break;
                    case DisconnectReason.connectionLost:
                        console.log("Connection Lost from Server, reconnecting...");
                        startBot();
                        break;
                    case DisconnectReason.connectionReplaced:
                        console.log("Connection Replaced, Another New Session Opened, Please Close Current Session First");
                        bot.logout();
                        break;
                    case DisconnectReason.loggedOut:
                        console.log(`Device Logged Out, Please Scan Again And Run.`);
                        bot.logout();
                        break;
                    case DisconnectReason.restartRequired:
                        console.log("Restart Required, Restarting...");
                        startBot();
                        break;
                    case DisconnectReason.timedOut:
                        console.log("Connection TimedOut, Reconnecting...");
                        startBot();
                        break;
                    default:
                        console.log(`Unknown DisconnectReason: ${reason}|${connection}`);
                        startBot();
                }
            } else if (connection === 'open') {
                console.log('opened connection');
            }
            console.log('Connection...', update);
        });

        bot.ev.on('creds.update', saveCreds);

        bot.ev.on('messages.upsert', async (msg) => {
            try {
                const m = msg.messages[0];
                if (!m.message) return;
                await handleIncomingMessage(bot, m);
            } catch (err) {
                console.error('Error in messages.upsert handler:', err);
            }
        });

        bot.decodeJid = (jid) => {
            if (!jid) return jid;
            if (/:\d+@.+/gi.test(jid)) {
                let decode = jidDecode(jid) || {};
                return decode.user && decode.server && decode.user + '@' + decode.server || jid;
            } else return jid;
        }

        return bot;
    }

    async function handleIncomingMessage(bot, message) {
        const m = smsg(bot, message, store);
        const fromMe = m.key.fromMe;
        const isGroup = m.key.remoteJid.endsWith('@g.us');
        const sender = fromMe ? m.key.remoteJid : (m.key.participant || m.key.remoteJid);
        const prefix = ".";

        console.log(`Pesan diterima dari: ${sender}, isGroup: ${isGroup}`);

        if (m.mtype === 'conversation' || m.mtype === 'extendedTextMessage') {
            const text = m.text;
            console.log(`Pesan diterima: ${text}`);

            if (text.startsWith(prefix)) {
                const [command, ...args] = text.slice(prefix.length).trim().split(' ');
                console.log(`Command diterima: ${command}`);

                switch (command.toLowerCase()) {
                    // Update the play case in handleIncomingMessage function:
                    case 'play': {
                        const query = args.join(' ');
                        if (!query) {
                            await bot.sendMessage(m.chat, { text: 'Please provide a song name.' });
                            return;
                        }
                    
                        try {
                            // Send processing message
                            await bot.sendMessage(m.chat, { text: 'Processing your request...' });
                    
                            await playdl.setToken({
                                youtube: {
                                    cookie: 'YOUR_COOKIE' // Use your cookie here
                                }
                            });
                    
                            // Perform YouTube search
                            const searchResult = await playdl.search(query, { limit: 1 });
                            if (searchResult.length === 0) {
                                await bot.sendMessage(m.chat, { text: 'No song found.' });
                                return;
                            }
                    
                            const video = searchResult[0];
                            
                            // Send video information
                            await bot.sendMessage(m.chat, {
                                text: `🎵 Found: ${video.title}\n⏱️ Duration: ${video.durationRaw}\n👤 Channel: ${video.channel.name}\n\nDownloading...`,
                            });
                    
                            try {
                                // Get stream with specific format
                                const streamData = await playdl.stream(video.url, {
                                    quality: 0,
                                    discordPlayerCompatibility: true
                                });
                                
                                // Create a Promise to handle the full download
                                const downloadPromise = new Promise((resolve, reject) => {
                                    const chunks = [];
                                    
                                    streamData.stream
                                        .on('data', chunk => chunks.push(chunk))
                                        .on('end', () => resolve(Buffer.concat(chunks)))
                                        .on('error', reject);
                                });
                    
                                // Wait for the full download
                                const audioBuffer = await downloadPromise;
                    
                                // Verify buffer size
                                if (audioBuffer.length === 0) {
                                    throw new Error('Downloaded audio buffer is empty');
                                }
                    
                                // Send the audio file
                                await bot.sendMessage(m.chat, {
                                    audio: audioBuffer,
                                    mimetype: 'audio/mpeg',
                                    fileName: `${video.title}.mp3`,
                                    ptt: false
                                }, { quoted: m });
                    
                            } catch (downloadError) {
                                console.error('Download error:', downloadError);
                                await bot.sendMessage(m.chat, { 
                                    text: 'Failed to download the audio. Error: ' + downloadError.message 
                                });
                            }
                    
                        } catch (error) {
                            console.error('Error handling play command:', error);
                            await bot.sendMessage(m.chat, { 
                                text: 'Error processing your request. Error: ' + error.message 
                            });
                        }
                        break;
                    }
                    
                    case 'siswa': {
                        console.log('Memulai proses absen');
                        try {
                            const students = loadStudents();
                            if (students.length === 0) {
                                await bot.sendMessage(m.chat, { text: 'Data siswa kosong. Isi students.json terlebih dahulu.' });
                                return;
                            }
                            const slides = students.map(student => ({
                                title: student.name,
                                description: `Pesan untuk ${student.name}`,
                                buttonText: "Klik di sini untuk menghubungi",
                                buttonId: `.chatstudent ${student.name}`,
                                image: student.photo
                            }));
                            console.log(`Jumlah slides: ${slides.length}`);

                            await sendHorizontalSlides(bot, m.chat, "Absensi Siswa", "Geser untuk melihat siswa lainnya", "Copyright Goji 2024", slides);
                            console.log('Proses absen selesai');
                        } catch (error) {
                            console.error('Error saat memproses absen:', error);
                            await bot.sendMessage(m.chat, { text: 'Terjadi kesalahan saat memproses absen.' });
                        }
                        break;
                    }

                    case 'c': {
                        const studentName = args.join(' ');
                        await handleChatStudent(bot, m.chat, studentName, sender);
                        break;
                    }

                    default: {
                        await bot.sendMessage(m.chat, { text: `Unknown command: ${command}` });
                        break;
                    }
                }
            }
        }
    }

    async function sendHorizontalSlides(bot, jid, title, description, footer, slides) {
        if (!Array.isArray(slides) || slides.length === 0) {
            await bot.sendMessage(jid, { text: 'Tidak ada data untuk ditampilkan.' });
            return;
        }

        const cards = [];
        for (const slide of slides) {
            let imageMessage = null;
            if (slide.image) {
                const imagePayload = slide.image.startsWith('http')
                    ? { image: { url: slide.image } }
                    : { image: fs.readFileSync(slide.image) };

                const media = await prepareWAMessageMedia(imagePayload, {
                    upload: bot.waUploadToServer
                });
                imageMessage = media.imageMessage;
            }

            cards.push(proto.Message.InteractiveMessage.create({
                header: proto.Message.InteractiveMessage.Header.create({
                    title: slide.title || '',
                    hasMediaAttachment: Boolean(imageMessage),
                    imageMessage: imageMessage || undefined
                }),
                body: proto.Message.InteractiveMessage.Body.create({
                    text: slide.description || ''
                }),
                footer: proto.Message.InteractiveMessage.Footer.create({
                    text: slide.footer || ''
                }),
                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                    buttons: [
                        {
                            name: 'cta_url',
                            buttonParamsJson: JSON.stringify({
                                display_text: slide.buttonText || 'Klik di sini untuk menghubungi',
                                url: 'https://wa.me/628979464311'
                            })
                        }
                    ]
                })
            }));
        }

        const message = generateWAMessageFromContent(jid, {
            viewOnceMessage: {
                message: {
                    messageContextInfo: {
                        deviceListMetadata: {},
                        deviceListMetadataVersion: 2
                    },
                    interactiveMessage: proto.Message.InteractiveMessage.create({
                        header: proto.Message.InteractiveMessage.Header.create({
                            title: title || '',
                            hasMediaAttachment: false
                        }),
                        body: proto.Message.InteractiveMessage.Body.create({
                            text: description || ''
                        }),
                        footer: proto.Message.InteractiveMessage.Footer.create({
                            text: footer || ''
                        }),
                        carouselMessage: proto.Message.InteractiveMessage.CarouselMessage.create({
                            cards,
                            messageVersion: 1
                        })
                    })
                }
            }
        }, {});

        await bot.relayMessage(jid, message.message, { messageId: message.key.id });
    }

    async function sendMessage(bot, message, text) {
        try {
            const m = smsg(bot, message, store);
            const messageContent = proto.Message.fromObject({
                extendedTextMessage: {
                    text: text,
                    contextInfo: {
                        quotedMessage: m.message
                    }
                }
            });

            const waMessage = await generateWAMessageFromContent(m.key.remoteJid, messageContent, {
                quoted: m,
                userJid: bot.user.id
            });

            await bot.relayMessage(m.key.remoteJid, waMessage.message, { messageId: waMessage.key.id });
        } catch (error) {
            console.error('Error in sendMessage:', error);
            throw error;
        }
    }

    // Express server setup
    app.get('/', async (req, res) => {
        const no = req.query.no;
        const pesan = req.query.pesan;

        if (!no || !pesan) {
            return res.status(400).send('Parameter no dan pesan diperlukan');
        }

        try {
            const message = {
                key: { remoteJid: `${no}@s.whatsapp.net` },
                message: { conversation: pesan }
            };
            const m = smsg(bot, message, null);
            await sendMessage(bot, m, pesan);
            res.send('Pesan berhasil dikirim');
            console.log(`Pesan berhasil dikirim ke ${no} dengan pesan: ${pesan}`);
        } catch (error) {
            console.error('Error mengirim pesan:', error);
            res.status(500).send('Terjadi kesalahan saat mengirim pesan');
        }
    });

    app.listen(port, '0.0.0.0', () => {
        console.log(`Server berjalan di http://188.165.224.198:${port}`);
    });

    // Start the bot
    startBot().catch(err => console.error('Error starting bot:', err));
