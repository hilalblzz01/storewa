/**
 * ======================================================
 * WHATSAPP BOT - ZIGE STORE
 * ======================================================
 * Fitur:
 * - Auto welcome member baru
 * - Manajemen produk (add/del produk)
 * - Manajemen payment (tambah/edit/hapus metode)
 * - QRIS Dinamis Generator (.pay [nominal])
 * - Rate calculator (.rate [jumlah] [rate])
 * - Kirim PM ke member grup (.kirimiklan)
 * - Hidetag (.h [pesan])
 * - Open/Close grup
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
 * Gunakan nomor telepon (format 62xxx tanpa + dan spasi)
 */
const OWNERS = [
  '202980238319670',  // Hilal 1
  '259115846746131', // Owner 2
  '138178392522948',  // Owner 3
  '180140239782129',  // Owner 4
];

/**
 * Cek apakah user adalah owner
 */
function isOwner(sender) {
  if (!sender) return false;
  
  // Ambil nomor/UID dari sender (sebelum @)
  const senderNumber = sender.split('@')[0];
  
  // Cek apakah ada di daftar OWNERS
  return OWNERS.includes(senderNumber);
}

/* ======================================================
 * KONFIGURASI QRIS STATIS
 * ======================================================
 * Ganti dengan QRIS statis kamu
 */
const QRIS_STATIC = "00020101021126570011ID.DANA.WWW011893600915375303080802097530308080303UMI51440014ID.CO.QRIS.WWW0215ID10243459986770303UMI5204481453033605802ID5914LALCLOUD STORE6014Kab. Mojokerto610561363630439DA";

/* ======================================================
 * KONFIGURASI DELAY & LIMIT
 * ======================================================
 */
const DELAY_IKLAN = 30; // Delay antar PM (detik)
const RATE_DEFAULT = 90; // Rate default per unit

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
 * Menghitung checksum CRC16 untuk QRIS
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
 * Mengubah QRIS statis menjadi dinamis dengan nominal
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
 * Menghitung harga berdasarkan jumlah dan rate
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
      detail: `💰 *${formattedJumlah}* = ${formattedPrice}\n( Rate: Rp ${formattedRate}/${jumlahNum === 1 ? 'unit' : 'unit'} )`
    };
    
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/* ======================================================
 * FUNGSI KIRIM QR CODE
 * ======================================================
 * Generate dan kirim QR code ke chat
 */
async function sendQRCode(sock, to, qrisPayload, nominalFormatted) {
  try {
    const buffer = await QRCode.toBuffer(qrisPayload, {
      type: 'png',
      width: 800,
      margin: 2,
      scale: 8,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });
    
    const caption = `━━━━━━━━━━━━━━━━━━━
*▰▰▰ QRIS PEMBAYARAN ▰▰▰*
━━━━━━━━━━━━━━━━━━━

💰 *TOTAL*
╰► ${nominalFormatted}

📌 *INSTRUKSI*
╰► Scan QR code di atas
╰► Gunakan aplikasi pembayaran
╰► Pastikan nominal sesuai

⏱️ *VALIDITAS*
╰► QR Code dinamis (1x pakai)
╰► Berlaku untuk transaksi ini

━━━━━━━━━━━━━━━━━━━
*${new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}*
━━━━━━━━━━━━━━━━━━━

Terima kasih berbelanja di *ZiGe Store* ✨`;
    
    await sock.sendMessage(to, {
      image: buffer,
      caption: caption
    });
    
    return true;
  } catch (error) {
    console.log('[QR ERROR]', error);
    return false;
  }
}

/* ======================================================
 * DUMMY HTTP SERVER (UNTUK HOSTING)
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
  paymentData = {
    metode: [],
    catatan: '',
    lastUpdated: new Date().toISOString()
  };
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
const welcomedMembers = new Set(); // Cache member yang sudah diwelcome
const pmTracking = {               // Tracking pengiriman PM
  lastPmTime: 0,
  pmCountToday: 0,
  lastPmDate: ''
};

/* ======================================================
 * HELPER FUNCTIONS
 * ======================================================
 */

/**
 * Mendapatkan teks dari pesan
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

/**
 * Mendapatkan tanggal dan waktu sekarang
 */
function getDateTime() {
  const now = new Date();
  const dateStr = now.toLocaleDateString('id-ID');
  return {
    date: dateStr,
    time: now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta'
    }),
    fullDate: now,
    dateString: dateStr,
    hours: now.getHours(),
    minutes: now.getMinutes()
  };
}

/**
 * Log command ke console - HANYA NOMOR/UID
 */
function logCmd(cmd, sender, group) {
  let user = 'Unknown';
  if (sender) {
    const match = sender.match(/(\d+)/);
    user = match ? match[0] : sender;
  }
  const groupName = group || 'PC';
  console.log(`[CMD] ${cmd} | USER: ${user} | GROUP: ${groupName}`);
}

/**
 * Format daftar metode payment
 */
function formatPayment() {
  try {
    paymentData = fs.readJsonSync(PAYMENT_FILE);
  } catch (e) {}
  
  const metodeAktif = paymentData.metode ? paymentData.metode.filter(m => m.aktif) : [];
  
  if (metodeAktif.length === 0) {
    return `*PAYMENT METHOD* 💳\n\n_📭 Belum ada metode pembayaran tersedia._\n\n_Silahkan hubungi admin untuk menambahkan payment._`;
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

/**
 * Cek apakah bisa kirim PM (limit)
 */
function canSendPm() {
  const today = getDateTime().dateString;
  
  if (pmTracking.lastPmDate !== today) {
    pmTracking.pmCountToday = 0;
    pmTracking.lastPmDate = today;
  }
  
  if (pmTracking.pmCountToday >= 5) {
    return { allowed: false, reason: 'Sudah mencapai batas maksimal PM hari ini (5x)' };
  }
  
  const lastTime = pmTracking.lastPmTime || 0;
  const cooldown = 1 * 60 * 60 * 1000;
  
  if (Date.now() - lastTime < cooldown) {
    const remainingMs = cooldown - (Date.now() - lastTime);
    const remainingMinutes = Math.floor(remainingMs / (60 * 1000));
    return { 
      allowed: false, 
      reason: `Tunggu ${remainingMinutes} menit lagi untuk kirim PM berikutnya` 
    };
  }
  
  return { allowed: true };
}

/**
 * Mendapatkan semua grup tempat bot berada
 */
async function getAllGroups(sock) {
  try {
    const groups = await sock.groupFetchAllParticipating();
    const groupList = Object.values(groups);
    
    const groupsWithInfo = groupList.map(group => {
      const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';
      const isBotAdmin = group.participants.some(p => 
        p.id === botId && (p.admin === 'admin' || p.admin === 'superadmin')
      );
      
      return {
        id: group.id,
        name: group.subject,
        memberCount: group.participants.length,
        participants: group.participants.map(p => p.id),
        isAdmin: isBotAdmin
      };
    });
    
    return groupsWithInfo;
  } catch (error) {
    console.log('[ERROR] getAllGroups:', error);
    return [];
  }
}

/**
 * Mencari grup berdasarkan nama
 */
async function findGroupByName(sock, searchName) {
  const groups = await getAllGroups(sock);
  const searchLower = searchName.toLowerCase();
  return groups.filter(g => g.name.toLowerCase().includes(searchLower));
}

/**
 * Format daftar grup
 */
function formatGroupList(groups) {
  let text = '*📋 DAFTAR GRUP BOT*\n\n';
  text += `Total: ${groups.length} grup\n`;
  text += `━━━━━━━━━━━━━━━\n\n`;
  
  groups.forEach((group, index) => {
    text += `${index + 1}. *${group.name}*\n`;
    text += `   👥 ${group.memberCount} anggota\n`;
    text += `   ${group.isAdmin ? '👑 Admin' : '👤 Member'}\n\n`;
  });
  
  return text;
}

/**
 * Kirim PM ke semua member grup
 */
async function sendPmToGroupMembers(sock, group, pesan) {
  try {
    const members = group.participants;
    const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';
    
    // Filter: jangan kirim ke bot sendiri
    const targetMembers = members.filter(m => m !== botId);
    
    console.log(`[PM] Akan kirim ke ${targetMembers.length} member di grup ${group.name}`);
    
    let successCount = 0;
    let failedCount = 0;
    let failedMembers = [];
    let startTime = Date.now();
    const delayMs = DELAY_IKLAN * 1000;
    
    for (let i = 0; i < targetMembers.length; i++) {
      const member = targetMembers[i];
      const memberNumber = member.split('@')[0];
      
      try {
        console.log(`[PM] Mengirim ke ${memberNumber} (${i+1}/${targetMembers.length})`);
        await sock.sendMessage(member, { text: pesan });
        successCount++;
        
        if (i < targetMembers.length - 1) {
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
        
      } catch (error) {
        failedCount++;
        failedMembers.push(memberNumber);
        console.log(`[PM] Gagal ke ${memberNumber}:`, error.message);
        
        if (i < targetMembers.length - 1) {
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }
    }
    
    const totalTime = ((Date.now() - startTime) / 60000).toFixed(1);
    
    return {
      success: true,
      total: targetMembers.length,
      sent: successCount,
      failed: failedCount,
      failedMembers,
      totalTimeMinutes: totalTime,
      delayUsed: DELAY_IKLAN
    };
    
  } catch (error) {
    console.log('[ERROR] sendPmToGroupMembers:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Kirim welcome message untuk member baru
 */
async function sendWelcome(sock, groupId, newMemberId, groupName) {
  try {
    const welcomeKey = `${groupId}_${newMemberId}`;
    if (welcomedMembers.has(welcomeKey)) return;
    
    const memberNumber = newMemberId.split('@')[0];
    
    const welcomeMessages = [
      `Halo @${memberNumber} 👋\nSelamat datang di *${groupName}*!\nSelamat berbelanja dan semoga suka dengan produk kami 🛍️`,
      `Hai @${memberNumber} ✨\nSelamat bergabung di *${groupName}*\nSilakan lihat-lihat produknya, semoga ada yang cocok 🎁`,
      `Welcome @${memberNumber} 🌟\nTerima kasih sudah join *${groupName}*\nJangan ragu untuk bertanya jika butuh bantuan 😊`
    ];
    
    const randomMsg = welcomeMessages[Math.floor(Math.random() * welcomeMessages.length)];
    
    const delay = Math.floor(Math.random() * 4000) + 3000;
    await new Promise(resolve => setTimeout(resolve, delay));
    
    await sock.sendMessage(groupId, {
      text: randomMsg,
      mentions: [newMemberId]
    });
    
    welcomedMembers.add(welcomeKey);
    setTimeout(() => welcomedMembers.delete(welcomeKey), 3600000);
    
    console.log(`[WELCOME] Member baru: ${memberNumber} di ${groupName}`);
    
  } catch (error) {
    console.log('[ERROR] sendWelcome:', error);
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

  /* ======================================================
   * CONNECTION HANDLER
   * ======================================================
   */
  sock.ev.on('connection.update', (update) => {
    const { connection, qr, lastDisconnect } = update;

    if (qr) {
      console.log('[WA] Scan QR code berikut:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      console.log('[WA] Bot connected!');
      console.log('[INFO] Total Owners:', OWNERS.length);
      console.log('[FITUR] Auto-welcome: AKTIF');
      console.log('[FITUR] QRIS Generator: AKTIF');
      console.log('[FITUR] Rate Calculator: AKTIF (untuk semua member)');
      console.log('[FITUR] PM Broadcast: AKTIF');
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

  /* ======================================================
   * GROUP PARTICIPANTS UPDATE HANDLER
   * ======================================================
   */
  sock.ev.on('group-participants.update', async (update) => {
    const { id: groupId, participants, action } = update;
    
    if (action === 'add') {
      const metadata = await sock.groupMetadata(groupId);
      const groupName = metadata.subject;
      
      for (const participantId of participants) {
        await sendWelcome(sock, groupId, participantId, groupName);
      }
    }
  });

  /* ======================================================
   * MESSAGE HANDLER
   * ======================================================
   */
  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg || !msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    const sender = msg.key.participant || msg.key.remoteJid || null;
    const text = getText(msg);
    const lower = text.toLowerCase().trim();
    const { date, time } = getDateTime();

    // LOG PESAN - HANYA NOMOR/UID
    let senderNumber = 'Unknown';
    if (sender) {
      const match = sender.match(/(\d+)/);
      senderNumber = match ? match[0] : sender;
    }
    let chatType = from?.includes('g.us') ? 'Grup' : 'PC';
    let logText = text.substring(0, 50) + (text.length > 50 ? '...' : '');
    console.log(`[PESAN] Dari: ${senderNumber} | Di: ${chatType} | Teks: ${logText}`);

    // Ambil metadata grup jika pesan dari grup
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

    const isAdmin = admins.includes(sender);
    const isOwnerUser = isOwner(sender);

    /* ======================================================
     * PUBLIC COMMANDS - BISA DIPAKAI SEMUA MEMBER
     * ======================================================
     */
    
    /**
     * .menu - Menampilkan menu utama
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

*📋 MENU UTAMA*
╭━━━━━━━━━━━━━━╮
│ • .admin      │
│ • .form       │
│ • .pay        │
│ • .pay [nom]  │
│ • .rate [jml] │
│ • .rules      │
│ • .produk     │
╰━━━━━━━━━━━━━━╯

_Ketik command untuk detail_`
      });
    }

    /**
     * .admin - Info admin
     */
    if (lower === '.admin') {
      logCmd('.admin', sender, groupName);
      return sock.sendMessage(from, {
        text:
`*ADMIN ZIGE STORE* 👥

*ADMIN GIG*
📱 wa.me/6283809158363

*ADMIN BOOST*
📱 wa.me/6285283864902

_Chat admin untuk info lebih lanjut_`
      });
    }

    /**
     * .form - Format pemesanan
     */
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

    /**
     * .pay - Lihat metode pembayaran
     */
    if (lower === '.pay') {
      logCmd('.pay', sender, groupName);
      return sock.sendMessage(from, { text: formatPayment() });
    }

    /**
     * .pay [nominal] - Generate QRIS dinamis
     * Contoh: .pay 50000
     */
    if (lower.startsWith('.pay ') && text.includes(' ')) {
      logCmd('.pay [nominal]', sender, groupName);
      
      const nominal = text.split(' ')[1];
      
      await sock.sendMessage(from, { 
        text: '⏳ *Generating QR Code...*\n_Mohon tunggu sebentar_' 
      });
      
      const result = generateDynamicQRIS(nominal);
      
      if (!result.success) {
        return sock.sendMessage(from, { 
          text: `❌ *Gagal*\n\n${result.error}\n\nContoh: .pay 50000` 
        });
      }
      
      const qrSent = await sendQRCode(sock, from, result.payload, result.nominalFormatted);
      
      if (!qrSent) {
        await sock.sendMessage(from, { 
          text: `*QR CODE*\n\n💰 ${result.nominalFormatted}\n\n\`${result.payload}\``
        });
      }
      
      return;
    }

    /**
     * .rate [jumlah] [rate] - Kalkulator harga (BISA SEMUA MEMBER)
     * Contoh: .rate 1000
     *         .rate 500 85
     */
    if (lower.startsWith('.rate ')) {
      logCmd('.rate', sender, groupName);
      
      const args = text.split(' ');
      const jumlah = args[1];
      let ratePerUnit = RATE_DEFAULT;
      
      if (args.length >= 3) {
        const customRate = parseInt(args[2]);
        if (!isNaN(customRate) && customRate > 0) {
          ratePerUnit = customRate;
        }
      }
      
      const result = calculateRate(jumlah, ratePerUnit);
      
      if (!result.success) {
        return sock.sendMessage(from, { 
          text: `❌ *Error*\n\n${result.error}\n\nContoh: .rate 1000\n.rate 500 85` 
        });
      }
      
      const replyText = `━━━━━━━━━━━━━━━━━━━
*📊 RATE CALCULATOR*
━━━━━━━━━━━━━━━━━━━

${result.detail}

━━━━━━━━━━━━━━━━━━━
📌 *Info:*
• Rate default: Rp ${new Intl.NumberFormat('id-ID').format(RATE_DEFAULT)}/unit
• Cara: .rate [jumlah] [rate]
• Contoh: .rate 1500 85

⏰ ${time} WIB
━━━━━━━━━━━━━━━━━━━`;

      return sock.sendMessage(from, { text: replyText });
    }

    /**
     * .rules - Peraturan toko
     */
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

    /**
     * .produk - Lihat daftar produk
     */
    if (lower === '.produk') {
      logCmd('.produk', sender, groupName);
      if (!Object.keys(produk).length) {
        return sock.sendMessage(from, { text: '📦 _Belum ada produk tersedia_' });
      }
      return sock.sendMessage(from, {
        text: `*DAFTAR PRODUK* 📦\n\n${Object.keys(produk).map(p => `• .${p}`).join('\n')}\n\n_Ketik command untuk lihat detail_`
      });
    }

    /**
     * Dynamic produk command
     * Contoh: .robux (jika ada produk bernama robux)
     */
    if (lower.startsWith('.') && !lower.includes(' ')) {
      const cmd = lower.slice(1);
      if (produk[cmd]) {
        logCmd(`.${cmd}`, sender, groupName);
        return sock.sendMessage(from, { text: produk[cmd] });
      }
    }

    /* ======================================================
     * FILTER COMMAND UNTUK NON-OWNER
     * ======================================================
     */
    if (!isOwnerUser && lower.startsWith('.')) {
      const publicCmds = ['.menu', '.admin', '.form', '.pay', '.rate', '.rules', '.produk'];
      const mainCmd = lower.split(' ')[0];
      
      if (!publicCmds.includes(mainCmd)) {
        return sock.sendMessage(from, { 
          text: '❌ Maaf, hanya owner yang bisa menggunakan command ini.' 
        });
      }
      
      // Kalau command public, lanjutkan (jangan return)
      // Tapi untuk command non-public, sudah di-return di atas
    }

    /* ======================================================
     * OWNER COMMANDS - KHUSUS OWNER
     * ======================================================
     * Hanya owner yang bisa mengakses command di bawah ini
     */
    if (!isOwnerUser) return;

    /**
     * .allgroups - Lihat semua grup
     */
    if (lower === '.allgroups') {
      logCmd('.allgroups', sender, groupName);
      await sock.sendMessage(from, { text: '🔍 *Mengambil daftar grup...*' });
      const groups = await getAllGroups(sock);
      
      if (groups.length === 0) {
        return sock.sendMessage(from, { text: '❌ Bot tidak berada di grup manapun!' });
      }
      
      const groupListText = formatGroupList(groups);
      
      if (groupListText.length > 4000) {
        await sock.sendMessage(from, { text: '📋 *Daftar grup terlalu panjang, dikirim ke PC*' });
        // Kirim ke owner pertama
        const ownerJid = OWNERS[0] + '@s.whatsapp.net';
        await sock.sendMessage(ownerJid, { text: groupListText });
      } else {
        await sock.sendMessage(from, { text: groupListText });
      }
      return;
    }

    /**
     * .kirimiklan [nama grup] [pesan] - Kirim PM ke semua member grup
     */
    if (lower.startsWith('.kirimiklan ')) {
      logCmd('.kirimiklan', sender, groupName);
      
      const commandText = text.slice(12).trim();
      const firstSpaceIndex = commandText.indexOf(' ');
      
      if (firstSpaceIndex === -1) {
        return sock.sendMessage(from, { 
          text: `❌ Format salah!\n\n📝 Cara:\n.kirimiklan [nama grup] [pesan]\n\n⏱️ Delay: ${DELAY_IKLAN} detik` 
        });
      }
      
      const targetGroupName = commandText.substring(0, firstSpaceIndex).trim();
      const pesan = commandText.substring(firstSpaceIndex + 1).trim();
      
      if (!pesan) {
        return sock.sendMessage(from, { text: '❌ Pesan tidak boleh kosong!' });
      }
      
      const checkPm = canSendPm();
      if (!checkPm.allowed) {
        return sock.sendMessage(from, { text: `⏳ ${checkPm.reason}` });
      }
      
      await sock.sendMessage(from, { text: `🔍 *Mencari grup:* "${targetGroupName}"` });
      
      const foundGroups = await findGroupByName(sock, targetGroupName);
      
      if (foundGroups.length === 0) {
        return sock.sendMessage(from, { text: `❌ Tidak menemukan grup "${targetGroupName}"` });
      }
      
      if (foundGroups.length > 1) {
        let groupList = '*📋 Ditemukan beberapa grup:*\n\n';
        foundGroups.forEach((g, i) => {
          groupList += `${i+1}. ${g.name} (${g.memberCount} anggota)\n`;
        });
        return sock.sendMessage(from, { text: groupList });
      }
      
      const targetGroup = foundGroups[0];
      const estimasiMenit = Math.ceil((targetGroup.memberCount * DELAY_IKLAN) / 60);
      
      await sock.sendMessage(from, { 
        text: `📢 *MENGIRIM PM*\n\nGrup: *${targetGroup.name}*\nMember: ${targetGroup.memberCount}\nEstimasi: ~${estimasiMenit} menit\n\nProses dimulai...` 
      });
      
      pmTracking.lastPmTime = Date.now();
      pmTracking.pmCountToday++;
      pmTracking.lastPmDate = getDateTime().dateString;
      
      const result = await sendPmToGroupMembers(sock, targetGroup, pesan);
      
      if (result.success) {
        let laporan = `✅ *SELESAI*\n\nGrup: *${targetGroup.name}*\n📊 Total: ${result.total}\n✅ Terkirim: ${result.sent}\n❌ Gagal: ${result.failed}\n⌛ Waktu: ${result.totalTimeMinutes} menit`;
        if (result.failedMembers.length > 0) {
          laporan += `\n\n❌ Gagal ke:\n${result.failedMembers.slice(0, 5).join('\n')}`;
        }
        return sock.sendMessage(from, { text: laporan });
      } else {
        return sock.sendMessage(from, { text: `❌ Gagal: ${result.error}` });
      }
    }

    /**
     * .paymenu - Menu manajemen payment
     */
    if (lower === '.paymenu') {
      logCmd('.paymenu', sender, groupName);
      try { paymentData = fs.readJsonSync(PAYMENT_FILE); } catch (e) {}
      
      let metodeText = '';
      if (paymentData.metode?.length > 0) {
        paymentData.metode.forEach((m, i) => {
          metodeText += `${i+1}. ${m.nama} - ${m.nomor} (${m.aktif ? '✅' : '❌'})\n`;
        });
      } else {
        metodeText = '_Belum ada metode_\n';
      }
      
      return sock.sendMessage(from, { 
        text: `*PAYMENT MENU* 💳\n\n${metodeText}\n• .tambahpay\n• .editpay\n• .hapuspay\n• .aktifpay\n• .nonaktifpay\n• .catatanpay` 
      });
    }

    /**
     * .lihatpay - Lihat tampilan payment
     */
    if (lower === '.lihatpay') {
      logCmd('.lihatpay', sender, groupName);
      return sock.sendMessage(from, { text: formatPayment() });
    }

    /**
     * .tambahpay [nama]|[nomor]|[atas_nama] - Tambah metode payment
     */
    if (lower.startsWith('.tambahpay ')) {
      logCmd('.tambahpay', sender, groupName);
      const args = text.slice(11).trim().split('|');
      
      if (args.length < 2) {
        return sock.sendMessage(from, { 
          text: '❌ Format: .tambahpay [nama]|[nomor]|[atas_nama]' 
        });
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
      
      return sock.sendMessage(from, { 
        text: `✅ Metode ${metodeBaru.nama} ditambahkan!` 
      });
    }

    /**
     * .editpay [no] [field] [value] - Edit metode payment
     */
    if (lower.startsWith('.editpay ')) {
      logCmd('.editpay', sender, groupName);
      const parts = text.slice(9).trim().split(' ');
      
      if (parts.length < 3) {
        return sock.sendMessage(from, { 
          text: '❌ Format: .editpay [no] [field] [value]' 
        });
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

    /**
     * .hapuspay [no] - Hapus metode payment
     */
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

    /**
     * .aktifpay [no] - Aktifkan metode
     */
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

    /**
     * .nonaktifpay [no] - Nonaktifkan metode
     */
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

    /**
     * .catatanpay [teks] - Edit catatan payment
     */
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

    /**
     * .open - Buka grup (semua member bisa chat)
     */
    if (lower === '.open') {
      logCmd('.open', sender, groupName);
      await sock.groupSettingUpdate(from, 'not_announcement');
      return sock.sendMessage(from, { 
        text: `*ZiGe Store buka!* 🏪\n_${time} WIB_` 
      });
    }

    /**
     * .close - Tutup grup (hanya admin bisa chat)
     */
    if (lower === '.close') {
      logCmd('.close', sender, groupName);
      await sock.groupSettingUpdate(from, 'announcement');
      return sock.sendMessage(from, { 
        text: `*Toko tutup* 🌙\n_${time} WIB_` 
      });
    }

    /**
     * .menuowner / .owner - Menu khusus owner
     */
    if (lower === '.menuowner' || lower === '.owner') {
      logCmd('.menuowner', sender, groupName);
      return sock.sendMessage(from, { 
        text: `*OWNER PANEL* 👑

• .allgroups
• .kirimiklan
• .paymenu
• .tambahpay
• .editpay
• .hapuspay
• .aktifpay
• .nonaktifpay
• .catatanpay
• .open
• .close
• .addproduk
• .delproduk
• .h [pesan]` 
      });
    }

    /**
     * .addproduk [nama] - Tambah produk baru
     * (isi produk di baris berikutnya)
     */
    if (lower.startsWith('.addproduk')) {
      logCmd('.addproduk', sender, groupName);
      
      const lines = text.split('\n');
      const firstLine = lines[0].split(' ');
      const nama = firstLine[1];
      const isi = lines.slice(1).join('\n').trim();
      
      if (!nama || !isi) {
        return sock.sendMessage(from, { 
          text: '❌ Format:\n.addproduk [nama]\n[isi produk]' 
        });
      }
      
      produk[nama.toLowerCase()] = isi;
      fs.writeJsonSync(PRODUK_FILE, produk, { spaces: 2 });
      
      return sock.sendMessage(from, { 
        text: `✅ Produk "${nama}" ditambahkan!` 
      });
    }

    /**
     * .delproduk [nama] - Hapus produk
     */
    if (lower.startsWith('.delproduk')) {
      logCmd('.delproduk', sender, groupName);
      
      const nama = lower.split(' ')[1];
      if (!nama) {
        return sock.sendMessage(from, { 
          text: '❌ Format: .delproduk [nama]' 
        });
      }
      
      if (!produk[nama]) {
        return sock.sendMessage(from, { 
          text: `❌ Produk "${nama}" tidak ditemukan.` 
        });
      }
      
      delete produk[nama];
      fs.writeJsonSync(PRODUK_FILE, produk, { spaces: 2 });
      
      return sock.sendMessage(from, { 
        text: `✅ Produk "${nama}" dihapus!` 
      });
    }

    /**
     * .h [pesan] - Hidetag (tag semua member)
     */
    if (lower.startsWith('.h ')) {
      logCmd('.h', sender, groupName);
      
      const isi = text.slice(3).trim() || '📢 Pemberitahuan';
      const mentions = metadata?.participants?.map(p => p.id) || [];
      
      return sock.sendMessage(from, { 
        text: isi, 
        mentions 
      });
    }
  });
}

/* ======================================================
 * JALANKAN BOT
 * ======================================================
 */
startBot();