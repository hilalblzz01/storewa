/**
 * ======================================================
 * WHATSAPP BOT - ZIGE STORE
 * ======================================================
 */

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const qrcode = require('qrcode-terminal');
const fs = require('fs-extra');
const P = require('pino');
const http = require('http');
const QRCode = require('qrcode');

/* ======================================================
 * KONFIGURASI MULTI OWNER
 * ======================================================
 */
const OWNERS = [
  '202980238319670',
  '259115846746131',
  '138178392522948',
  '63789441482951',
];

function isOwner(sender) {
  if (!sender) return false;
  const senderNumber = sender.split('@')[0];
  return OWNERS.includes(senderNumber);
}

/* ======================================================
 * KONFIGURASI QRIS STATIS
 * ======================================================
 */
const QRIS_STATIC = "00020101021126570011ID.DANA.WWW011893600915300044101202090004410120303UMI51440014ID.CO.QRIS.WWW0215ID10264717524060303UMI5204594553033605802ID5910Zigge Shop6004350161052845263044BA9";

/* ======================================================
 * KONFIGURASI DELAY & LIMIT
 * ======================================================
 */
const DELAY_IKLAN = 30;
const RATE_DEFAULT = 90;

/* ======================================================
 * FILE STORAGE
 * ======================================================
 */
const PRODUK_FILE = './produk.json';
const PAYMENT_FILE = './payment.json';
const IKLAN_FILE = './iklan.json';

/* ======================================================
 * FUNGSI CRC16 UNTUK QRIS
 * ======================================================
 */
function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* ======================================================
 * FUNGSI GENERATE QRIS DINAMIS
 * ======================================================
 */
function generateDynamicQRIS(nominal) {
  try {
    const nominalValue = parseInt(nominal);
    if (isNaN(nominalValue) || nominalValue <= 0) {
      return { success: false, error: "Nominal harus berupa angka positif!" };
    }
    if (nominalValue > 999999999) {
      return { success: false, error: "Nominal terlalu besar (maksimal 999.999.999)!" };
    }

    const nominalStr = nominalValue.toString();
    let base = QRIS_STATIC.slice(0, -4);
    base = base.replace("010211", "010212");
    let parts = base.split("5802ID");

    if (parts.length !== 2) {
      return { success: false, error: "Format QRIS tidak valid!" };
    }

    const amountTag = "54" + String(nominalStr.length).padStart(2, "0") + nominalStr + "5802ID";
    let final = parts[0] + amountTag + parts[1];
    final += crc16(final);

    return {
      success: true,
      payload: final,
      nominal: nominalValue,
      nominalFormatted: new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: 0
      }).format(nominalValue)
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/* ======================================================
 * FUNGSI RATE CALCULATOR
 * ======================================================
 */
function calculateRate(jumlah, ratePerUnit = RATE_DEFAULT) {
  try {
    const jumlahNum = parseInt(jumlah);
    if (isNaN(jumlahNum) || jumlahNum <= 0) {
      return { success: false, error: "Jumlah harus berupa angka positif!" };
    }

    const totalPrice = jumlahNum * ratePerUnit;

    const formattedPrice = new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(totalPrice);

    const formattedJumlah = new Intl.NumberFormat('id-ID').format(jumlahNum);
    const formattedRate = new Intl.NumberFormat('id-ID').format(ratePerUnit);

    return {
      success: true,
      jumlah: jumlahNum,
      jumlahFormatted: formattedJumlah,
      rate: ratePerUnit,
      total: totalPrice,
      totalFormatted: formattedPrice,
      detail: `💰 *${formattedJumlah}* = ${formattedPrice}\n( Rate: Rp ${formattedRate}/unit )`
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/* ======================================================
 * FUNGSI KIRIM QR CODE
 * ======================================================
 */
async function sendQRCode(sock, to, qrisPayload, nominalFormatted) {
  try {
    const buffer = await QRCode.toBuffer(qrisPayload, {
      type: 'png',
      width: 800,
      margin: 2,
      scale: 8,
      color: { dark: '#000000', light: '#FFFFFF' }
    });

    const caption =
`━━━━━━━━━━━━━━━━━━━
*QRIS PEMBAYARAN*
━━━━━━━━━━━━━━━━━━━

💰 *Total:* ${nominalFormatted}

📌 *Instruksi:*
- Scan QR code di atas
- Gunakan aplikasi pembayaran
- Pastikan nominal sesuai

⏱ QR Code berlaku untuk transaksi ini

━━━━━━━━━━━━━━━━━━━
${new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
━━━━━━━━━━━━━━━━━━━

Terima kasih berbelanja di *ZiGe Store* ✨`;

    await sock.sendMessage(to, { image: buffer, caption });
    return true;
  } catch (error) {
    console.log('[QR ERROR]', error);
    return false;
  }
}

/* ======================================================
 * DUMMY HTTP SERVER
 * ======================================================
 */
const PORT = process.env.PORT || 10000;
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('Bot is running');
}).listen(PORT, () => {
  console.log('[SERVER] Dummy HTTP running on port', PORT);
});

/* ======================================================
 * INISIALISASI FILE STORAGE
 * ======================================================
 */
fs.ensureFileSync(PRODUK_FILE);
let produk = fs.readJsonSync(PRODUK_FILE, { throws: false }) || {};

fs.ensureFileSync(PAYMENT_FILE);
let paymentData;
try {
  paymentData = fs.readJsonSync(PAYMENT_FILE);
  if (!paymentData.metode) paymentData.metode = [];
  if (!paymentData.catatan) paymentData.catatan = '';
  if (!paymentData.lastUpdated) paymentData.lastUpdated = new Date().toISOString();
} catch (e) {
  paymentData = { metode: [], catatan: '', lastUpdated: new Date().toISOString() };
  fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
}

fs.ensureFileSync(IKLAN_FILE);
let iklanData = fs.readJsonSync(IKLAN_FILE, { throws: false }) || {
  activeIklan: "🛍️ *PROMO ZIGE STORE* 🛍️\n\nYokk masih open! PT PT x8 24 jam\nHarga: Rp 17.000 saja\nKapan lagi?\n\nKetik .menu untuk order",
  lastIklanGlobal: 0,
  iklanCountToday: 0,
  lastIklanDate: ''
};

/* ======================================================
 * TRACKING & CACHE
 * ======================================================
 */
const welcomedMembers = new Set();
const goodbyedMembers = new Set();
const pmTracking = { lastPmTime: 0, pmCountToday: 0, lastPmDate: '' };

/* ======================================================
 * STATUS WELCOME & GOODBYE PER GRUP
 * ======================================================
 * Key: groupId, Value: true/false
 */
const welcomeStatus = {};  // default ON
const goodbyeStatus = {};  // default ON

function isWelcomeOn(groupId) {
  return welcomeStatus[groupId] !== false; // default true
}

function isGoodbyeOn(groupId) {
  return goodbyeStatus[groupId] !== false; // default true
}

/* ======================================================
 * HELPER FUNCTIONS
 * ======================================================
 */
function getText(msg) {
  return (
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.buttonsResponseMessage?.selectedButtonId ||
    msg.message?.listResponseMessage?.singleSelectReply?.selectedRowId ||
    ''
  ).trim();
}

function getDateTime() {
  const now = new Date();
  const dateStr = now.toLocaleDateString('id-ID');
  return {
    date: dateStr,
    time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }),
    fullDate: now,
    dateString: dateStr,
    hours: now.getHours(),
    minutes: now.getMinutes()
  };
}

function logCmd(cmd, sender, group) {
  let user = 'Unknown';
  if (sender) {
    const match = sender.match(/(\d+)/);
    user = match ? match[0] : sender;
  }
  console.log(`[CMD] ${cmd} | USER: ${user} | GROUP: ${group || 'PC'}`);
}

function formatPayment() {
  try { paymentData = fs.readJsonSync(PAYMENT_FILE); } catch (e) {}

  const metodeAktif = paymentData.metode ? paymentData.metode.filter(m => m.aktif) : [];

  if (metodeAktif.length === 0) {
    return `*PAYMENT METHOD* 💳\n\n_Belum ada metode pembayaran tersedia._\n_Hubungi admin untuk info lebih lanjut._`;
  }

  let text = '*PAYMENT METHOD* 💳\n\n';
  metodeAktif.forEach((metode, index) => {
    text += `*${index + 1}. ${metode.nama}*\n`;
    text += `📱 ${metode.nomor}\n`;
    if (metode.atas_nama && metode.atas_nama.trim() !== '') {
      text += `👤 a.n. ${metode.atas_nama}\n`;
    }
    text += '\n';
  });

  if (paymentData.catatan && paymentData.catatan.trim() !== '') {
    text += `_${paymentData.catatan}_\n`;
  }

  return text;
}

function canSendPm() {
  const today = getDateTime().dateString;
  if (pmTracking.lastPmDate !== today) {
    pmTracking.pmCountToday = 0;
    pmTracking.lastPmDate = today;
  }
  if (pmTracking.pmCountToday >= 5) {
    return { allowed: false, reason: 'Sudah mencapai batas maksimal PM hari ini (5x)' };
  }
  const cooldown = 1 * 60 * 60 * 1000;
  if (Date.now() - (pmTracking.lastPmTime || 0) < cooldown) {
    const remainingMinutes = Math.floor((cooldown - (Date.now() - pmTracking.lastPmTime)) / 60000);
    return { allowed: false, reason: `Tunggu ${remainingMinutes} menit lagi` };
  }
  return { allowed: true };
}

async function getAllGroups(sock) {
  try {
    const groups = await sock.groupFetchAllParticipating();
    return Object.values(groups).map(group => ({
      id: group.id,
      name: group.subject,
      memberCount: group.participants.length,
      participants: group.participants.map(p => p.id),
      isAdmin: group.participants.some(p =>
        p.id.split('@')[0].split(':')[0] === sock.user.id.split('@')[0].split(':')[0] &&
        (p.admin === 'admin' || p.admin === 'superadmin')
      )
    }));
  } catch (error) {
    console.log('[ERROR] getAllGroups:', error);
    return [];
  }
}

function formatGroupList(groups) {
  let text = '*DAFTAR GRUP BOT*\n\n';
  text += `Total: ${groups.length} grup\n`;
  text += `━━━━━━━━━━━━━━━\n\n`;
  groups.forEach((group, index) => {
    text += `${index + 1}. *${group.name}*\n`;
    text += `   👥 ${group.memberCount} anggota\n`;
    text += `   ${group.isAdmin ? '👑 Admin' : '👤 Member'}\n\n`;
  });
  return text;
}

async function sendPmToGroupMembers(sock, group, pesan) {
  try {
    const botNumber = sock.user.id.split('@')[0].split(':')[0];
    const targetMembers = group.participants.filter(m => !m.includes(botNumber));

    console.log(`[PM] Akan kirim ke ${targetMembers.length} member di grup ${group.name}`);

    let successCount = 0, failedCount = 0, failedMembers = [];
    const startTime = Date.now();
    const delayMs = DELAY_IKLAN * 1000;

    for (let i = 0; i < targetMembers.length; i++) {
      const member = targetMembers[i];
      try {
        console.log(`[PM] Mengirim ke ${member.split('@')[0]} (${i + 1}/${targetMembers.length})`);
        await sock.sendMessage(member, { text: pesan });
        successCount++;
      } catch (error) {
        failedCount++;
        failedMembers.push(member.split('@')[0]);
        console.log(`[PM] Gagal ke ${member.split('@')[0]}:`, error.message);
      }
      if (i < targetMembers.length - 1) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }

    return {
      success: true,
      total: targetMembers.length,
      sent: successCount,
      failed: failedCount,
      failedMembers,
      totalTimeMinutes: ((Date.now() - startTime) / 60000).toFixed(1),
      delayUsed: DELAY_IKLAN
    };
  } catch (error) {
    console.log('[ERROR] sendPmToGroupMembers:', error);
    return { success: false, error: error.message };
  }
}

async function sendWelcome(sock, groupId, newMemberId, groupName) {
  try {
    if (!isWelcomeOn(groupId)) return;

    const welcomeKey = `${groupId}_${newMemberId}`;
    if (welcomedMembers.has(welcomeKey)) return;

    const memberNumber = newMemberId.split('@')[0];
    let metadata;
    try { metadata = await sock.groupMetadata(groupId); } catch (e) {}

    const welcomeMessages = [
`━━━━━━━━━━━━━━━━━━━
*SELAMAT DATANG* ✨
━━━━━━━━━━━━━━━━━━━

Hai @${memberNumber} 👋
Selamat bergabung di *${groupName}*!

Total Member: ${metadata?.participants?.length || '?'} 👥
Bergabung: ${new Date().toLocaleTimeString('id-ID')} WIB

━━━━━━━━━━━━━━━━━━━
Selamat berbelanja di *ZiGe Store*! 🛍️`,

`━━━━━━━━━━━━━━━━━━━
*WELCOME* ✨
━━━━━━━━━━━━━━━━━━━

Halo @${memberNumber} 🌟
Selamat datang di *${groupName}*!

Member ke-${metadata?.participants?.length || '?'}
Gabung: ${new Date().toLocaleTimeString('id-ID')} WIB

━━━━━━━━━━━━━━━━━━━
Jangan lupa cek produk kami! ✨`,

`━━━━━━━━━━━━━━━━━━━
*NEW MEMBER* ✨
━━━━━━━━━━━━━━━━━━━

@${memberNumber} joined *${groupName}*

Total Members: ${metadata?.participants?.length || '?'}
Joined: ${new Date().toLocaleTimeString('id-ID')} WIB

━━━━━━━━━━━━━━━━━━━
Welcome to ZiGe Store! 🎉`
    ];

    const randomMsg = welcomeMessages[Math.floor(Math.random() * welcomeMessages.length)];
    await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 4000) + 3000));
    await sock.sendMessage(groupId, { text: randomMsg, mentions: [newMemberId] });

    welcomedMembers.add(welcomeKey);
    setTimeout(() => welcomedMembers.delete(welcomeKey), 3600000);
    console.log(`[WELCOME] Member baru: ${memberNumber} di ${groupName}`);
  } catch (error) {
    console.log('[ERROR] sendWelcome:', error);
  }
}

async function sendGoodbye(sock, groupId, oldMemberId, groupName) {
  try {
    if (!isGoodbyeOn(groupId)) return;

    const goodbyeKey = `${groupId}_${oldMemberId}`;
    if (goodbyedMembers.has(goodbyeKey)) return;

    const memberNumber = oldMemberId.split('@')[0];
    let metadata;
    try { metadata = await sock.groupMetadata(groupId); } catch (e) {}

    const goodbyeMessages = [
`━━━━━━━━━━━━━━━━━━━
*SELAMAT TINGGAL* 👋
━━━━━━━━━━━━━━━━━━━

@${memberNumber} telah keluar dari grup

Total Member: ${metadata?.participants?.length || '?'} 👥
Waktu: ${new Date().toLocaleTimeString('id-ID')} WIB

━━━━━━━━━━━━━━━━━━━
Semoga sukses selalu! ✨`,

`━━━━━━━━━━━━━━━━━━━
*MEMBER KELUAR* 🚶
━━━━━━━━━━━━━━━━━━━

@${memberNumber} left the group

Total Members: ${metadata?.participants?.length || '?'}
Left at: ${new Date().toLocaleTimeString('id-ID')} WIB

━━━━━━━━━━━━━━━━━━━
Goodbye! 👋`
    ];

    const randomMsg = goodbyeMessages[Math.floor(Math.random() * goodbyeMessages.length)];
    await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 3000) + 2000));
    await sock.sendMessage(groupId, { text: randomMsg, mentions: [oldMemberId] });

    goodbyedMembers.add(goodbyeKey);
    setTimeout(() => goodbyedMembers.delete(goodbyeKey), 3600000);
    console.log(`[GOODBYE] Member keluar: ${memberNumber} dari ${groupName}`);
  } catch (error) {
    console.log('[ERROR] sendGoodbye:', error);
  }
}

/* ======================================================
 * MAIN BOT FUNCTION
 * ======================================================
 */
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./session');
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger: P({ level: 'silent' }),
    auth: state,
    generateHighQualityLinkPreview: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, qr, lastDisconnect } = update;
    if (qr) {
      console.log('[WA] Scan QR code berikut:');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      console.log('[WA] Bot connected!');
      console.log('[INFO] Total Owners:', OWNERS.length);
    }
    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode;
      console.log('[WA] Disconnected:', reason);
      if (reason !== DisconnectReason.loggedOut) {
        startBot();
      } else {
        console.log('[WA] Logged out, hapus folder session untuk login ulang');
      }
    }
  });

  sock.ev.on('group-participants.update', async (update) => {
    const { id: groupId, participants, action } = update;
    const metadata = await sock.groupMetadata(groupId);
    const groupName = metadata.subject;

    if (action === 'add') {
      for (const participantId of participants) {
        await sendWelcome(sock, groupId, participantId, groupName);
      }
    } else if (action === 'remove') {
      for (const participantId of participants) {
        await sendGoodbye(sock, groupId, participantId, groupName);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg || !msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    const sender = msg.key.participant || msg.key.remoteJid || null;
    const text = getText(msg);
    const lower = text.toLowerCase().trim();
    const { date, time } = getDateTime();

    let senderNumber = 'Unknown';
    if (sender) {
      const match = sender.match(/(\d+)/);
      senderNumber = match ? match[0] : sender;
    }

    const chatType = from?.includes('g.us') ? 'Grup' : 'PC';
    const logText = text.substring(0, 50) + (text.length > 50 ? '...' : '');
    console.log(`[PESAN] Dari: ${senderNumber} | Di: ${chatType} | Teks: ${logText}`);

    let metadata = null;
    let groupName = 'Private Chat';
    let admins = [];

    if (from?.endsWith('@g.us')) {
      try {
        metadata = await sock.groupMetadata(from);
        groupName = metadata.subject;
        admins = metadata.participants.filter(p => p.admin).map(p => p.id);
      } catch (e) {
        console.log('[ERROR] Gagal ambil metadata grup');
      }
    }

    const isOwnerUser = isOwner(sender);

    /* ======================================================
     * PUBLIC COMMANDS
     * ======================================================
     */

    if (lower === '.menu') {
      logCmd('.menu', sender, groupName);
      return sock.sendMessage(from, {
        text:
`━━━━━━━━━━━━━━━━━━━
*ZIGE STORE* 🏪
━━━━━━━━━━━━━━━━━━━

📅 ${date}
⏰ ${time} WIB

*MENU UTAMA*
- .admin
- .form
- .pay
- .pay [nominal]
- .rate [jumlah]
- .rules
- .produk

━━━━━━━━━━━━━━━━━━━`
      });
    }

    if (lower === '.admin') {
      logCmd('.admin', sender, groupName);
      return sock.sendMessage(from, {
        text:
`*ADMIN ZIGE STORE* 👥

*Admin Gig*
📱 wa.me/6283809158363

*Admin Boost*
📱 wa.me/6285283864902

_Chat admin untuk info lebih lanjut_`
      });
    }

    if (lower === '.form') {
      logCmd('.form', sender, groupName);
      return sock.sendMessage(from, {
        text:
`*FORMAT PEMESANAN* 📝

Username :
Item :
Jumlah :
Total Harga :
Metode Bayar :

_Kirim format ini ke admin_`
      });
    }

    if (lower === '.pay') {
      logCmd('.pay', sender, groupName);
      return sock.sendMessage(from, { text: formatPayment() });
    }

    if (lower.startsWith('.pay ') && text.includes(' ')) {
      logCmd('.pay [nominal]', sender, groupName);
      const nominal = text.split(' ')[1];

      await sock.sendMessage(from, { text: '⏳ Generating QR Code...' });

      const result = generateDynamicQRIS(nominal);
      if (!result.success) {
        return sock.sendMessage(from, { text: `❌ Gagal\n\n${result.error}\n\nContoh: .pay 50000` });
      }

      const qrSent = await sendQRCode(sock, from, result.payload, result.nominalFormatted);
      if (!qrSent) {
        await sock.sendMessage(from, { text: `*QR CODE*\n\n💰 ${result.nominalFormatted}\n\n\`${result.payload}\`` });
      }
      return;
    }

    if (lower.startsWith('.rate ')) {
      logCmd('.rate', sender, groupName);
      const args = text.split(' ');
      const jumlah = args[1];
      let ratePerUnit = RATE_DEFAULT;

      if (args.length >= 3) {
        const customRate = parseInt(args[2]);
        if (!isNaN(customRate) && customRate > 0) ratePerUnit = customRate;
      }

      const result = calculateRate(jumlah, ratePerUnit);
      if (!result.success) {
        return sock.sendMessage(from, { text: `❌ Error\n\n${result.error}\n\nContoh: .rate 1000\n.rate 500 85` });
      }

      return sock.sendMessage(from, {
        text:
`━━━━━━━━━━━━━━━━━━━
*RATE CALCULATOR* 📊
━━━━━━━━━━━━━━━━━━━

${result.detail}

Rate default: Rp ${new Intl.NumberFormat('id-ID').format(RATE_DEFAULT)}/unit
Format: .rate [jumlah] [rate]

⏰ ${time} WIB
━━━━━━━━━━━━━━━━━━━`
      });
    }

    if (lower === '.rules') {
      logCmd('.rules', sender, groupName);
      return sock.sendMessage(from, {
        text:
`*RULES ZIGE STORE* ⚠️

❌ No refund
❌ No link
❌ No promosi

_Terima kasih sudah mematuhi rules!_ ✅`
      });
    }

    if (lower === '.produk') {
      logCmd('.produk', sender, groupName);
      if (!Object.keys(produk).length) {
        return sock.sendMessage(from, { text: '📦 _Belum ada produk tersedia_' });
      }
      return sock.sendMessage(from, {
        text: `*DAFTAR PRODUK* 📦\n\n${Object.keys(produk).map(p => `- .${p}`).join('\n')}\n\n_Ketik command untuk lihat detail_`
      });
    }

    if (lower.startsWith('.') && !lower.includes(' ')) {
      const cmd = lower.slice(1);
      if (produk[cmd]) {
        logCmd(`.${cmd}`, sender, groupName);
        return sock.sendMessage(from, { text: produk[cmd] });
      }
    }

    /* ======================================================
     * FILTER NON-OWNER
     * ======================================================
     */
    if (!isOwnerUser && lower.startsWith('.')) {
      const publicCmds = ['.menu', '.admin', '.form', '.pay', '.rate', '.rules', '.produk'];
      const mainCmd = lower.split(' ')[0];
      if (!publicCmds.includes(mainCmd)) {
        return sock.sendMessage(from, { text: '❌ Maaf, hanya owner yang bisa menggunakan command ini.' });
      }
    }

    if (!isOwnerUser) return;

    /* ======================================================
     * OWNER COMMANDS
     * ======================================================
     */

    if (lower === '.allgroups') {
      logCmd('.allgroups', sender, groupName);
      await sock.sendMessage(from, { text: '🔍 Mengambil daftar grup...' });
      const groups = await getAllGroups(sock);

      if (groups.length === 0) {
        return sock.sendMessage(from, { text: '❌ Bot tidak berada di grup manapun!' });
      }

      const groupListText = formatGroupList(groups);
      if (groupListText.length > 4000) {
        await sock.sendMessage(from, { text: 'Daftar grup terlalu panjang, dikirim ke PC' });
        const ownerJid = OWNERS[0] + '@s.whatsapp.net';
        await sock.sendMessage(ownerJid, { text: groupListText });
      } else {
        await sock.sendMessage(from, { text: groupListText });
      }
      return;
    }

    /* ======================================================
     * .kick - Kick member dari grup
     * Format: reply pesan target + .kick  ATAU  .kick @mention
     * ======================================================
     */
    if (lower === '.kick' || lower.startsWith('.kick ')) {
      logCmd('.kick', sender, groupName);

      if (!from.endsWith('@g.us')) {
        await sock.sendMessage(from, { text: '❌ Command ini hanya bisa digunakan di dalam grup!' });
        return;
      }

      // Ambil metadata grup fresh
      let groupMetadata;
      try {
        groupMetadata = await sock.groupMetadata(from);
      } catch (e) {
        console.log('[KICK] Error get group metadata:', e);
        await sock.sendMessage(from, { text: '❌ Gagal mendapatkan informasi grup!' });
        return;
      }

      const botNumber = sock.user.id.split('@')[0].split(':')[0];
      console.log('[KICK] Bot Number:', botNumber);
      console.log('[KICK] Participants:', groupMetadata.participants.map(p => `${p.id} (${p.admin || 'member'})`));

      // Cari target
      let targetUser = null;

      // Prioritas 1: dari reply
      if (msg.message?.extendedTextMessage?.contextInfo?.participant) {
        targetUser = msg.message.extendedTextMessage.contextInfo.participant;
        console.log('[KICK] Target dari reply:', targetUser);
      }

      // Prioritas 2: dari mention di contextInfo
      if (!targetUser && msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.length > 0) {
        targetUser = msg.message.extendedTextMessage.contextInfo.mentionedJid[0];
        console.log('[KICK] Target dari mention:', targetUser);
      }

      // Prioritas 3: dari teks @nomor
      if (!targetUser) {
        const mentionMatch = text.match(/@(\d+)/);
        if (mentionMatch) {
          const targetNum = mentionMatch[1];
          const matched = groupMetadata.participants.find(p =>
            p.id.split('@')[0].split(':')[0] === targetNum
          );
          if (matched) {
            targetUser = matched.id;
            console.log('[KICK] Target dari teks mention:', targetNum);
          }
        }
      }

      if (!targetUser) {
        await sock.sendMessage(from, {
          text: '❌ Target tidak ditemukan!\n\nCara pakai:\n- Reply pesan target lalu ketik .kick\n- .kick @mention'
        });
        return;
      }

      const targetNumberOnly = targetUser.split('@')[0].split(':')[0];

      // Validasi: owner
      if (OWNERS.includes(targetNumberOnly)) {
        await sock.sendMessage(from, { text: '❌ Tidak bisa mengkick owner!' });
        return;
      }

      // Validasi: bot sendiri
      if (targetNumberOnly === botNumber) {
        await sock.sendMessage(from, { text: '❌ Tidak bisa mengkick bot sendiri!' });
        return;
      }

      // Validasi: target ada di grup
      const targetParticipant = groupMetadata.participants.find(p => p.id === targetUser);
      if (!targetParticipant) {
        // Coba cari by nomor (handle perbedaan format @lid vs @s.whatsapp.net)
        const targetByNumber = groupMetadata.participants.find(p =>
          p.id.split('@')[0].split(':')[0] === targetNumberOnly
        );
        if (!targetByNumber) {
          await sock.sendMessage(from, { text: '❌ Target tidak ditemukan di grup ini!' });
          return;
        }
        // Gunakan ID yang ditemukan by nomor
        targetUser = targetByNumber.id;
      }

      // Validasi: target adalah admin
      const finalTarget = groupMetadata.participants.find(p => p.id === targetUser);
      if (finalTarget && (finalTarget.admin === 'admin' || finalTarget.admin === 'superadmin')) {
        await sock.sendMessage(from, { text: '❌ Tidak bisa mengkick admin grup!' });
        return;
      }

      await sock.sendMessage(from, {
        text: `⏳ Mengkick @${targetNumberOnly}...`,
        mentions: [targetUser]
      });

      try {
        console.log('[KICK] Attempting to kick:', targetUser);
        const result = await sock.groupParticipantsUpdate(from, [targetUser], 'remove');
        console.log('[KICK] Result:', result);

        await sock.sendMessage(from, {
          text: `✅ Berhasil mengkick @${targetNumberOnly} dari grup!`,
          mentions: [targetUser]
        });

        console.log(`[KICK] ${senderNumber} mengkick ${targetNumberOnly} dari ${groupName}`);

      } catch (error) {
        console.log('[ERROR] Kick failed:', error);
        if (error.message?.includes('not-authorized') || error.output?.statusCode === 401) {
          await sock.sendMessage(from, { text: '❌ Bot bukan admin grup! Jadikan bot admin dulu.' });
        } else if (error.message?.includes('forbidden')) {
          await sock.sendMessage(from, { text: '❌ Tidak bisa mengkick member ini!' });
        } else {
          await sock.sendMessage(from, { text: `❌ Gagal mengkick: ${error.message}` });
        }
      }

      return;
    }

    if (lower === '.welcome on') {
      logCmd('.welcome on', sender, groupName);
      if (!from.endsWith('@g.us')) {
        return sock.sendMessage(from, { text: '❌ Command ini hanya bisa digunakan di dalam grup!' });
      }
      welcomeStatus[from] = true;
      goodbyeStatus[from] = true;
      return sock.sendMessage(from, {
        text: '✅ *Sambutan aktif!*\nBot akan menyambut member baru dan mengirim pesan perpisahan.'
      });
    }

    if (lower === '.welcome off') {
      logCmd('.welcome off', sender, groupName);
      if (!from.endsWith('@g.us')) {
        return sock.sendMessage(from, { text: '❌ Command ini hanya bisa digunakan di dalam grup!' });
      }
      welcomeStatus[from] = false;
      goodbyeStatus[from] = false;
      return sock.sendMessage(from, {
        text: '🔕 *Sambutan dimatikan!*\nBot tidak akan mengirim pesan welcome/goodbye.'
      });
    }

    if (lower === '.welcome status') {
      logCmd('.welcome status', sender, groupName);
      if (!from.endsWith('@g.us')) {
        return sock.sendMessage(from, { text: '❌ Command ini hanya bisa digunakan di dalam grup!' });
      }
      const wStatus = isWelcomeOn(from) ? '✅ ON' : '🔕 OFF';
      const gStatus = isGoodbyeOn(from) ? '✅ ON' : '🔕 OFF';
      return sock.sendMessage(from, {
        text: `*STATUS SAMBUTAN*\n\nWelcome: ${wStatus}\nGoodbye: ${gStatus}`
      });
    }

    if (lower === '.paymenu') {
      logCmd('.paymenu', sender, groupName);
      try { paymentData = fs.readJsonSync(PAYMENT_FILE); } catch (e) {}

      let metodeText = '';
      if (paymentData.metode?.length > 0) {
        paymentData.metode.forEach((m, i) => {
          metodeText += `${i + 1}. ${m.nama} - ${m.nomor} (${m.aktif ? '✅' : '❌'})\n`;
        });
      } else {
        metodeText = '_Belum ada metode_\n';
      }

      return sock.sendMessage(from, {
        text: `*PAYMENT MENU* 💳\n\n${metodeText}\n- .tambahpay\n- .editpay\n- .hapuspay\n- .aktifpay\n- .nonaktifpay\n- .catatanpay`
      });
    }

    if (lower === '.lihatpay') {
      logCmd('.lihatpay', sender, groupName);
      return sock.sendMessage(from, { text: formatPayment() });
    }

    if (lower.startsWith('.tambahpay ')) {
      logCmd('.tambahpay', sender, groupName);
      const args = text.slice(11).trim().split('|');
      if (args.length < 2) {
        return sock.sendMessage(from, { text: '❌ Format: .tambahpay [nama]|[nomor]|[atas_nama]' });
      }
      const metodeBaru = {
        nama: args[0].trim(),
        nomor: args[1].trim(),
        atas_nama: args[2] ? args[2].trim() : '',
        aktif: true
      };
      if (!paymentData.metode) paymentData.metode = [];
      paymentData.metode.push(metodeBaru);
      paymentData.lastUpdated = new Date().toISOString();
      fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Metode ${metodeBaru.nama} ditambahkan!` });
    }

    if (lower.startsWith('.editpay ')) {
      logCmd('.editpay', sender, groupName);
      const parts = text.slice(9).trim().split(' ');
      if (parts.length < 3) {
        return sock.sendMessage(from, { text: '❌ Format: .editpay [no] [field] [value]' });
      }
      const index = parseInt(parts[0]) - 1;
      if (index < 0 || index >= paymentData.metode.length) {
        return sock.sendMessage(from, { text: '❌ Nomor tidak valid!' });
      }
      const field = parts[1].toLowerCase();
      const value = parts.slice(2).join(' ');
      if (!['nama', 'nomor', 'atas_nama'].includes(field)) {
        return sock.sendMessage(from, { text: '❌ Field harus: nama/nomor/atas_nama' });
      }
      paymentData.metode[index][field] = value;
      paymentData.lastUpdated = new Date().toISOString();
      fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Field ${field} diubah!` });
    }

    if (lower.startsWith('.hapuspay ')) {
      logCmd('.hapuspay', sender, groupName);
      const index = parseInt(text.slice(10).trim()) - 1;
      if (index < 0 || index >= paymentData.metode.length) {
        return sock.sendMessage(from, { text: '❌ Nomor tidak valid!' });
      }
      const deleted = paymentData.metode.splice(index, 1)[0];
      paymentData.lastUpdated = new Date().toISOString();
      fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Metode ${deleted.nama} dihapus!` });
    }

    if (lower.startsWith('.aktifpay ')) {
      logCmd('.aktifpay', sender, groupName);
      const index = parseInt(text.slice(10).trim()) - 1;
      if (index < 0 || index >= paymentData.metode.length) {
        return sock.sendMessage(from, { text: '❌ Nomor tidak valid!' });
      }
      paymentData.metode[index].aktif = true;
      paymentData.lastUpdated = new Date().toISOString();
      fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Metode diaktifkan!` });
    }

    if (lower.startsWith('.nonaktifpay ')) {
      logCmd('.nonaktifpay', sender, groupName);
      const index = parseInt(text.slice(13).trim()) - 1;
      if (index < 0 || index >= paymentData.metode.length) {
        return sock.sendMessage(from, { text: '❌ Nomor tidak valid!' });
      }
      paymentData.metode[index].aktif = false;
      paymentData.lastUpdated = new Date().toISOString();
      fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Metode dinonaktifkan!` });
    }

    if (lower.startsWith('.catatanpay ')) {
      logCmd('.catatanpay', sender, groupName);
      const catatan = text.slice(12).trim();
      if (!catatan) {
        return sock.sendMessage(from, { text: '❌ Catatan tidak boleh kosong!' });
      }
      paymentData.catatan = catatan;
      paymentData.lastUpdated = new Date().toISOString();
      fs.writeJsonSync(PAYMENT_FILE, paymentData, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Catatan diubah!` });
    }

    if (lower === '.open') {
      logCmd('.open', sender, groupName);
      await sock.groupSettingUpdate(from, 'not_announcement');
      return sock.sendMessage(from, { text: `*ZiGe Store buka!* 🏪\n_${time} WIB_` });
    }

    if (lower === '.close') {
      logCmd('.close', sender, groupName);
      await sock.groupSettingUpdate(from, 'announcement');
      return sock.sendMessage(from, { text: `*Toko tutup* 🌙\n_${time} WIB_` });
    }

    if (lower === '.menuowner' || lower === '.owner') {
      logCmd('.menuowner', sender, groupName);
      return sock.sendMessage(from, {
        text:
`*OWNER PANEL* 👑
━━━━━━━━━━━━━━━━━━━

- .allgroups
- .kirimiklan
- .kick
- .welcome on
- .welcome off
- .welcome status
- .paymenu
- .tambahpay
- .editpay
- .hapuspay
- .aktifpay
- .nonaktifpay
- .catatanpay
- .open
- .close
- .addproduk
- .delproduk
- .h [pesan]

━━━━━━━━━━━━━━━━━━━`
      });
    }

    if (lower.startsWith('.addproduk')) {
      logCmd('.addproduk', sender, groupName);
      const lines = text.split('\n');
      const firstLine = lines[0].split(' ');
      const nama = firstLine[1];
      const isi = lines.slice(1).join('\n').trim();

      if (!nama || !isi) {
        return sock.sendMessage(from, { text: '❌ Format:\n.addproduk [nama]\n[isi produk]' });
      }

      produk[nama.toLowerCase()] = isi;
      fs.writeJsonSync(PRODUK_FILE, produk, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Produk "${nama}" ditambahkan!` });
    }

    if (lower.startsWith('.delproduk')) {
      logCmd('.delproduk', sender, groupName);
      const nama = lower.split(' ')[1];
      if (!nama) {
        return sock.sendMessage(from, { text: '❌ Format: .delproduk [nama]' });
      }
      if (!produk[nama]) {
        return sock.sendMessage(from, { text: `❌ Produk "${nama}" tidak ditemukan.` });
      }
      delete produk[nama];
      fs.writeJsonSync(PRODUK_FILE, produk, { spaces: 2 });
      return sock.sendMessage(from, { text: `✅ Produk "${nama}" dihapus!` });
    }

    if (lower.startsWith('.h ')) {
      logCmd('.h', sender, groupName);
      const isi = text.slice(3).trim() || '📢 Pemberitahuan';
      const mentions = metadata?.participants?.map(p => p.id) || [];
      return sock.sendMessage(from, { text: isi, mentions });
    }

  });
}

/* ======================================================
 * JALANKAN BOT
 * ======================================================
 */
startBot();