require('dotenv').config();
const express = require('express');
const session = require('express-session');
const axios = require('axios');
const path = require('path');
const mongoose = require('mongoose');
const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  ChannelType,
  ActivityType,
} = require('discord.js');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const OWNER_USERNAME = (process.env.OWNER_DISCORD_USERNAME || 'p.hxmster').toLowerCase();
const OWNER_DISCORD_ID = (process.env.OWNER_DISCORD_ID || '').trim();

// ==================== MongoDB Atlas Connection & Schemas ====================
mongoose.set('bufferCommands', false);
const MONGO_URI = (process.env.MONGO_URI || '').trim();
if (!MONGO_URI) {
  console.error('❌ คำเตือน: ยังไม่ได้ตั้งค่า MONGO_URI ใน Environment Variables');
} else {
  mongoose
    .connect(MONGO_URI, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 10000,
    })
    .then(() => console.log('✅ เชื่อมต่อ MongoDB Atlas สำเร็จ (ข้อมูลสมาชิกและเหรียญถาวร)'))
    .catch((err) => console.error('❌ เชื่อมต่อ MongoDB ไม่สำเร็จ:', err.message));
}

const UserSchema = new mongoose.Schema({
  id: { type: String, unique: true, required: true }, // ใช้ usr_<discordId> เสมอ
  discordId: { type: String, unique: true, required: true },
  username: { type: String, required: true },
  discordUsername: { type: String, default: '' },
  avatar: { type: String, default: '' },
  coins: { type: Number, default: 0 },
  hasCreatorium: { type: Boolean, default: false },
  activeDiscount: { type: Object, default: null },
  createdAt: { type: String, default: () => new Date().toISOString() },
});

const GuildSchema = new mongoose.Schema({
  guildId: { type: String, unique: true, required: true },
  paused: { type: Boolean, default: false },
  boostChannelId: { type: String, default: '' },
  boostMessage: { type: String, default: '🚀 ขอบคุณ {user} ที่ช่วย Boost เซิร์ฟเวอร์ {server}!' },
  customCommands: { type: Array, default: [] },
  logs: { type: Array, default: [] },
});

const TopupSchema = new mongoose.Schema({
  id: { type: String, unique: true, required: true },
  userId: String,
  discordId: String,
  username: String,
  method: String,
  voucherHash: String,
  amount: Number,
  note: String,
  slipUrl: String,
  status: { type: String, default: 'pending' },
  createdAt: { type: String, default: () => new Date().toISOString() },
});

const CodeSchema = new mongoose.Schema({
  id: { type: String, unique: true, required: true },
  code: { type: String, unique: true, required: true },
  type: String,
  value: Number,
  maxUses: Number,
  usedBy: { type: [String], default: [] },
  createdAt: { type: String, default: () => new Date().toISOString() },
});

const BotStateSchema = new mongoose.Schema({
  key: { type: String, unique: true, default: 'global' },
  isOnline: { type: Boolean, default: true },
  status: { type: String, default: 'online' },
  activityType: { type: String, default: 'Custom' },
  activityText: { type: String, default: '' },
});

const UserModel = mongoose.model('User', UserSchema);
const GuildModel = mongoose.model('Guild', GuildSchema);
const TopupModel = mongoose.model('Topup', TopupSchema);
const CodeModel = mongoose.model('Code', CodeSchema);
const BotStateModel = mongoose.model('BotState', BotStateSchema);

// สร้างหรือดึงบัญชีผู้ใช้จากข้อมูล Discord อัตโนมัติ (ใช้ได้ทั้งตอนเติมเงินในดิสและล็อกอินเว็บ)
async function getOrCreateDiscordAccount(dUser) {
  const isOwner =
    (OWNER_DISCORD_ID && dUser.id === OWNER_DISCORD_ID) ||
    (dUser.username || '').toLowerCase() === OWNER_USERNAME;

  const avatarUrl = dUser.avatar
    ? `https://cdn.discordapp.com/avatars/${dUser.id}/${dUser.avatar}.png`
    : '';

  let account = await UserModel.findOne({ discordId: dUser.id });
  if (!account) {
    account = await UserModel.create({
      id: 'usr_' + dUser.id,
      discordId: dUser.id,
      username: dUser.username,
      discordUsername: dUser.username,
      avatar: avatarUrl,
      coins: 0,
      hasCreatorium: isOwner,
    });
  } else {
    account.username = dUser.username;
    account.discordUsername = dUser.username;
    if (avatarUrl) account.avatar = avatarUrl;
    if (isOwner) account.hasCreatorium = true;
    await account.save();
  }
  return account;
}

async function getGuildConfig(guildId) {
  const defaultCfg = {
    guildId,
    paused: false,
    boostChannelId: '',
    boostMessage: '🚀 ขอบคุณ {user} ที่ช่วย Boost เซิร์ฟเวอร์ {server}!',
    customCommands: [],
    logs: [],
    save: async () => {},
  };
  if (mongoose.connection.readyState !== 1) {
    console.warn(`⚠️ MongoDB ยังไม่เชื่อมต่อ (readyState=${mongoose.connection.readyState}) ใช้ค่าเริ่มต้นสำหรับ Guild ${guildId}`);
    return defaultCfg;
  }
  try {
    let cfg = await GuildModel.findOne({ guildId });
    if (!cfg) {
      cfg = await GuildModel.create({ guildId });
    }
    return cfg;
  } catch (err) {
    console.error(`❌ getGuildConfig Error (${guildId}):`, err.message);
    return defaultCfg;
  }
}

async function addGuildLog(guildId, text) {
  const cfg = await getGuildConfig(guildId);
  const time = new Date().toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok' });
  cfg.logs.unshift({ time, text });
  cfg.logs = cfg.logs.slice(0, 50);
  await cfg.save();
}

async function getGlobalBotState() {
  const defaultState = {
    key: 'global',
    isOnline: true,
    status: 'online',
    activityType: 'Custom',
    activityText: '',
    save: async () => {},
  };
  if (mongoose.connection.readyState !== 1) {
    return defaultState;
  }
  try {
    let state = await BotStateModel.findOne({ key: 'global' });
    if (!state) {
      state = await BotStateModel.create({ key: 'global' });
    }
    return state;
  } catch (err) {
    console.error('❌ getGlobalBotState Error:', err.message);
    return defaultState;
  }
}

// ==================== Express Middleware ====================
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'creatorium-bot-dashboard-secret-2026',
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 7 * 24 * 60 * 60 * 1000,
      sameSite: 'lax',
    },
  })
);
app.use(express.static(path.join(__dirname, 'public')));

// ==================== Discord Bot Client ====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel, Partials.Message],
});

let cachedOwnerUser = null;
let globalBotOnline = true;

async function applyBotPresenceFromDB() {
  if (!client.isReady()) return;
  try {
    const state = await getGlobalBotState();
    globalBotOnline = state.isOnline;

    if (!state.isOnline) {
      client.user.setPresence({ status: 'invisible', activities: [] });
      return;
    }

    const typeMap = {
      Custom: ActivityType.Custom,
      Playing: ActivityType.Playing,
      Listening: ActivityType.Listening,
      Watching: ActivityType.Watching,
      Competing: ActivityType.Competing,
    };

    const activities = state.activityText
      ? [
          {
            name: state.activityText,
            type: typeMap[state.activityType] ?? ActivityType.Custom,
            state: state.activityType === 'Custom' ? state.activityText : undefined,
          },
        ]
      : [];

    client.user.setPresence({
      status: state.status || 'online',
      activities,
    });
  } catch {}
}

async function getOwnerDiscordUser() {
  if (cachedOwnerUser) return cachedOwnerUser;
  if (OWNER_DISCORD_ID) {
    try {
      cachedOwnerUser = await client.users.fetch(OWNER_DISCORD_ID);
      return cachedOwnerUser;
    } catch {}
  }
  for (const guild of client.guilds.cache.values()) {
    try {
      const members = await guild.members.fetch({ query: OWNER_USERNAME, limit: 5 });
      const found = members.find((m) => m.user.username.toLowerCase() === OWNER_USERNAME);
      if (found) {
        cachedOwnerUser = found.user;
        return cachedOwnerUser;
      }
    } catch {}
  }
  return null;
}

async function notifyOwnerDM(payload) {
  try {
    const owner = await getOwnerDiscordUser();
    if (owner) {
      await owner.send(payload);
      return true;
    }
  } catch (err) {
    console.error('ส่ง DM หาเจ้าของเว็บไม่สำเร็จ:', err.message);
  }
  return false;
}

function isOwnerSession(user) {
  if (!user) return false;
  if (OWNER_DISCORD_ID && user.discordId === OWNER_DISCORD_ID) return true;
  return (user.discordUsername || '').toLowerCase() === OWNER_USERNAME;
}

// ==================== Built-in Topup Slash Commands + AI Commands Sync ====================
function getBuiltInSlashCommands() {
  const topupBank = new SlashCommandBuilder()
    .setName('topup-bank')
    .setDescription('เติมเหรียญเข้าเว็บไซต์ด้วยการโอนผ่านธนาคาร (แนบสลิป)')
    .addIntegerOption((opt) =>
      opt.setName('amount').setDescription('จำนวนเงินที่โอน (บาท)').setRequired(true).setMinValue(1)
    )
    .addAttachmentOption((opt) =>
      opt.setName('slip').setDescription('อัปโหลดรูปภาพสลิปการโอนเงิน').setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('note').setDescription('หมายเหตุเพิ่มเติม (ถ้ามี)').setRequired(false)
    );

  const topupTrueMoney = new SlashCommandBuilder()
    .setName('topup-truemoney')
    .setDescription('เติมเหรียญเข้าเว็บไซต์อัตโนมัติด้วยซองอั่งเปา TrueMoney Wallet')
    .addStringOption((opt) =>
      opt.setName('link').setDescription('ลิงก์ซองอั่งเปา https://gift.truemoney.com/campaign/?v=...').setRequired(true)
    );

  const balanceCmd = new SlashCommandBuilder()
    .setName('balance')
    .setDescription('ตรวจสอบยอดเหรียญคงเหลือในบัญชีเว็บไซต์ของคุณ');

  return [topupBank.toJSON(), topupTrueMoney.toJSON(), balanceCmd.toJSON()];
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runDynamicCommand(cmd, context) {
  const { guild, channel, user, member, replyFn, args, interaction } = context;

  if (cmd.grantRoleId && member) {
    try {
      await member.roles.add(cmd.grantRoleId);
    } catch {}
  }

  if (cmd.executionCode && cmd.executionCode.trim()) {
    try {
      const fn = new AsyncFunction(
        'client',
        'guild',
        'channel',
        'user',
        'member',
        'args',
        'interaction',
        'EmbedBuilder',
        'ActionRowBuilder',
        'ButtonBuilder',
        'ButtonStyle',
        'reply',
        cmd.executionCode
      );
      const handled = await fn(
        client,
        guild,
        channel,
        user,
        member,
        args,
        interaction || null,
        EmbedBuilder,
        ActionRowBuilder,
        ButtonBuilder,
        ButtonStyle,
        replyFn
      );
      if (handled === true) return;
    } catch (err) {
      console.error(`Dynamic Command Error (${cmd.trigger}):`, err);
      await replyFn({
        content: `⚠️ เกิดข้อผิดพลาดขณะรันคำสั่ง \`${cmd.trigger}\`: ${err.message}`,
        ephemeral: true,
      });
      return;
    }
  }

  const payload = {};
  if (cmd.replyType === 'embed' && cmd.embed) {
    const emb = new EmbedBuilder()
      .setTitle(cmd.embed.title || cmd.trigger)
      .setDescription(
        (cmd.embed.description || cmd.content || 'ดำเนินการเรียบร้อย')
          .replace(/{user}/g, `<@${user.id}>`)
          .replace(/{server}/g, guild?.name || '')
      )
      .setColor(cmd.embed.color || '#ffffff')
      .setFooter({ text: cmd.embed.footer || 'CREATORIUM AI System' })
      .setTimestamp();
    payload.embeds = [emb];
  } else {
    payload.content = (cmd.content || `✅ เรียกใช้งานคำสั่ง ${cmd.trigger}`)
      .replace(/{user}/g, `<@${user.id}>`)
      .replace(/{server}/g, guild?.name || '');
  }

  if (cmd.button?.enabled && cmd.button?.roleId) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`ai_role_${cmd.button.roleId}`)
        .setLabel(cmd.button.label || 'กดเพื่อรับยศ')
        .setStyle(ButtonStyle.Secondary)
    );
    payload.components = [row];
  }

  await replyFn(payload);
}

async function syncGuildSlashCommands(guildId) {
  if (!process.env.BOT_TOKEN || !process.env.CLIENT_ID) return;
  let cfg;
  try {
    cfg = await getGuildConfig(guildId);
  } catch (err) {
    console.error('Sync Slash Commands (getGuildConfig) Error:', err.message);
    return;
  }
  const approvedSlash = (cfg.customCommands || []).filter((c) => c.approved && c.trigger.startsWith('/'));

  const aiSlashDefs = approvedSlash.map((cmd) => {
    const cleanName =
      cmd.trigger
        .replace(/^\/+/, '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '')
        .slice(0, 32) || 'customcmd';
    const builder = new SlashCommandBuilder()
      .setName(cleanName)
      .setDescription((cmd.description || 'คำสั่ง AI').slice(0, 100));

    if (Array.isArray(cmd.slashOptions)) {
      for (const opt of cmd.slashOptions.slice(0, 5)) {
        const optName = (opt.name || 'input')
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '')
          .slice(0, 32);
        const optDesc = (opt.description || 'ระบุข้อมูล').slice(0, 100);
        if (opt.type === 'user') {
          builder.addUserOption((o) => o.setName(optName).setDescription(optDesc).setRequired(!!opt.required));
        } else if (opt.type === 'channel') {
          builder.addChannelOption((o) => o.setName(optName).setDescription(optDesc).setRequired(!!opt.required));
        } else if (opt.type === 'role') {
          builder.addRoleOption((o) => o.setName(optName).setDescription(optDesc).setRequired(!!opt.required));
        } else {
          builder.addStringOption((o) => o.setName(optName).setDescription(optDesc).setRequired(!!opt.required));
        }
      }
    }
    return builder.toJSON();
  });

  try {
    const rest = new REST({ version: '10' }).setToken(process.env.BOT_TOKEN);
    await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId), {
      body: [...getBuiltInSlashCommands(), ...aiSlashDefs],
    });
  } catch (err) {
    console.error('Sync Slash Commands Error:', err.message);
  }
}

// ==================== Discord Bot Events ====================
client.once('ready', async () => {
  console.log(`✅ Bot Online: ${client.user.tag}`);
  try {
    await applyBotPresenceFromDB();
  } catch (err) {
    console.error('❌ applyBotPresenceFromDB Error:', err.message);
  }
  try {
    await getOwnerDiscordUser();
  } catch (err) {
    console.error('❌ getOwnerDiscordUser Error:', err.message);
  }
  for (const guild of client.guilds.cache.values()) {
    try {
      await syncGuildSlashCommands(guild.id);
    } catch (err) {
      console.error(`❌ syncGuildSlashCommands Error (${guild.id}):`, err.message);
    }
  }
});

client.on('guildCreate', async (guild) => {
  try {
    await syncGuildSlashCommands(guild.id);
  } catch (err) {
    console.error(`❌ guildCreate sync Error (${guild.id}):`, err.message);
  }
});

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild || !globalBotOnline) return;
  const cfg = await getGuildConfig(message.guild.id);
  if (cfg.paused) return;

  const content = message.content.trim();
  const approvedPrefixCmds = (cfg.customCommands || []).filter((c) => c.approved && !c.trigger.startsWith('/'));

  for (const cmd of approvedPrefixCmds) {
    if (content === cmd.trigger || content.startsWith(cmd.trigger + ' ')) {
      if (cmd.adminOnly && !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply('⛔ คำสั่งนี้สำหรับแอดมินเท่านั้น');
      }
      const rawArgs = content.slice(cmd.trigger.length).trim();
      const argsList = rawArgs ? rawArgs.split(/\s+/) : [];
      if (cmd.deleteUserMessage) {
        message.delete().catch(() => {});
      }
      await runDynamicCommand(cmd, {
        guild: message.guild,
        channel: message.channel,
        user: message.author,
        member: message.member,
        args: { raw: rawArgs, list: argsList },
        replyFn: (payload) => message.channel.send(payload),
      });
      await addGuildLog(message.guild.id, `${message.author.tag} ใช้คำสั่ง ${cmd.trigger}`);
      break;
    }
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    const isOwnerAction =
      interaction.isButton() &&
      (interaction.customId.startsWith('owner_approve_') || interaction.customId.startsWith('owner_reject_'));

    if (!globalBotOnline && !isOwnerAction) {
      if (interaction.isRepliable()) {
        return interaction.reply({ content: '🔴 บอทปิดให้บริการชั่วคราวโดยผู้ดูแลระบบ', ephemeral: true });
      }
      return;
    }

    if (interaction.isChatInputCommand()) {
      const cmdName = interaction.commandName;

      // ===== 1. คำสั่งเติมเงินผ่านธนาคารบน Discord (/topup-bank) =====
      if (cmdName === 'topup-bank') {
        await interaction.deferReply({ ephemeral: true });
        const amount = interaction.options.getInteger('amount');
        const slip = interaction.options.getAttachment('slip');
        const note = interaction.options.getString('note') || '';

        if (!slip || !slip.contentType?.startsWith('image/')) {
          return interaction.editReply('❌ กรุณาแนบไฟล์รูปภาพสลิปการโอนเงินเท่านั้น');
        }

        const account = await getOrCreateDiscordAccount(interaction.user);
        const record = await TopupModel.create({
          id: 'top_' + Date.now(),
          userId: account.id,
          discordId: interaction.user.id,
          username: interaction.user.username,
          method: 'Discord SCB Bank',
          amount,
          note,
          slipUrl: slip.url,
          status: 'pending',
        });

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`owner_approve_topup_${record.id}`)
            .setLabel(`✅ ยืนยันสลิป (+${amount} เหรียญ)`)
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`owner_reject_topup_${record.id}`)
            .setLabel('❌ ปฏิเสธสลิป')
            .setStyle(ButtonStyle.Danger)
        );

        await notifyOwnerDM({
          embeds: [
            new EmbedBuilder()
              .setTitle('💸 มีรายการแจ้งโอนเงินพร้อมสลิปจาก Discord')
              .addFields(
                { name: 'ผู้ใช้งาน Discord', value: `<@${interaction.user.id}> (${interaction.user.username})`, inline: true },
                { name: 'จำนวนเงิน', value: `${amount} บาท (${amount} เหรียญ)`, inline: true },
                { name: 'หมายเหตุ', value: note || '-' }
              )
              .setImage(slip.url)
              .setColor('#22c55e')
              .setTimestamp(),
          ],
          components: [row],
        });

        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle('📩 ส่งหลักฐานสลิปเรียบร้อยแล้ว!')
              .setDescription(
                `ระบบได้ส่งสลิปจำนวน **${amount} บาท** ให้แอดมินตรวจสอบแล้ว\nเมื่อแอดมินกดยืนยัน เหรียญจะเข้าบัญชีบนเว็บไซต์ (${BASE_URL}) ของคุณทันที!`
              )
              .setColor('#ffffff'),
          ],
        });
      }

      // ===== 2. คำสั่งเติมเงินซองอั่งเปา TrueMoney บน Discord (/topup-truemoney) =====
      if (cmdName === 'topup-truemoney') {
        await interaction.deferReply({ ephemeral: true });
        const giftUrl = (interaction.options.getString('link') || '').trim();
        const match = giftUrl.match(/gift\.truemoney\.com\/campaign\/\?v=([a-zA-Z0-9]+)/);
        if (!match) {
          return interaction.editReply('❌ รูปแบบลิงก์ซองอั่งเปา TrueMoney Wallet ไม่ถูกต้อง');
        }

        const voucherHash = match[1];
        const exists = await TopupModel.findOne({ voucherHash, status: 'approved' });
        if (exists) {
          return interaction.editReply('❌ ซองอั่งเปานี้ถูกใช้งานไปแล้ว');
        }

        try {
          const phone = process.env.TRUEMONEY_PHONE || '0000000000';
          const redeemRes = await axios.post(
            `https://gift.truemoney.com/campaign/vouchers/${voucherHash}/redeem`,
            { mobile: phone, voucher_hash: voucherHash },
            { headers: { 'Content-Type': 'application/json' } }
          );

          const amountBaht = Number(redeemRes.data?.data?.my_ticket?.amount_baht || 0);
          if (amountBaht <= 0) {
            return interaction.editReply('❌ ไม่สามารถรับยอดเงินจากซองอั่งเปานี้ได้');
          }

          const account = await getOrCreateDiscordAccount(interaction.user);
          account.coins = (account.coins || 0) + amountBaht;
          await account.save();

          await TopupModel.create({
            id: 'tm_' + Date.now(),
            userId: account.id,
            discordId: interaction.user.id,
            username: interaction.user.username,
            method: 'Discord TrueMoney Wallet',
            voucherHash,
            amount: amountBaht,
            status: 'approved',
          });

          return interaction.editReply({
            embeds: [
              new EmbedBuilder()
                .setTitle('✅ เติมเงินซองอั่งเปาสำเร็จ!')
                .setDescription(
                  `รับยอดเงิน **${amountBaht} เหรียญ** เข้าบัญชีเว็บไซต์ของคุณเรียบร้อยแล้ว!\nยอดเหรียญคงเหลือปัจจุบัน: **🪙 ${account.coins} เหรียญ**`
                )
                .setColor('#22c55e'),
            ],
          });
        } catch (err) {
          const errMsg =
            err.response?.data?.status?.message ||
            'ซองอั่งเปาถูกใช้ไปแล้ว หมดอายุ หรือกรอกเบอร์รับซองในระบบไม่ถูกต้อง';
          return interaction.editReply(`❌ ${errMsg}`);
        }
      }

      // ===== 3. เช็กยอดเหรียญคงเหลือ (/balance) =====
      if (cmdName === 'balance') {
        await interaction.deferReply({ ephemeral: true });
        const account = await getOrCreateDiscordAccount(interaction.user);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle('🪙 ยอดเหรียญในบัญชีเว็บไซต์ CREATORIUM')
              .setDescription(
                `บัญชี: **${account.username}**\nยอดเหรียญคงเหลือ: **${account.coins} เหรียญ**\nสถานะ CREATORIUM: **${
                  account.hasCreatorium ? '✅ ปลดล็อคแล้ว' : '🔒 ยังไม่ปลดล็อค'
                }**`
              )
              .setColor('#ffffff'),
          ],
        });
      }

      // ===== 4. คำสั่ง AI แบบกำหนดเองในเซิร์ฟเวอร์ =====
      if (interaction.guild) {
        const cfg = await getGuildConfig(interaction.guild.id);
        if (cfg.paused) {
          return interaction.reply({ content: '⏸ บอทถูกหยุดชั่วคราว', ephemeral: true });
        }
        const triggerName = '/' + interaction.commandName;
        const cmd = (cfg.customCommands || []).find(
          (c) => c.approved && c.trigger.toLowerCase() === triggerName.toLowerCase()
        );
        if (!cmd) return;

        if (cmd.adminOnly && !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: '⛔ คำสั่งนี้สำหรับแอดมินเท่านั้น', ephemeral: true });
        }

        const argsMap = {};
        if (Array.isArray(cmd.slashOptions)) {
          for (const opt of cmd.slashOptions) {
            const optName = (opt.name || 'input').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
            argsMap[optName] =
              interaction.options.getUser(optName) ||
              interaction.options.getChannel(optName) ||
              interaction.options.getRole(optName) ||
              interaction.options.getString(optName);
          }
        }

        await runDynamicCommand(cmd, {
          guild: interaction.guild,
          channel: interaction.channel,
          user: interaction.user,
          member: interaction.member,
          args: argsMap,
          interaction,
          replyFn: (payload) =>
            interaction.replied || interaction.deferred
              ? interaction.followUp(payload)
              : interaction.reply(payload),
        });
        await addGuildLog(interaction.guild.id, `${interaction.user.tag} ใช้คำสั่ง ${cmd.trigger}`);
      }
      return;
    }

    if (interaction.isButton()) {
      const id = interaction.customId;

      // อนุมัติ / ปฏิเสธคำสั่ง AI ใน DM
      if (id.startsWith('owner_approve_cmd_') || id.startsWith('owner_reject_cmd_')) {
        if (interaction.user.username.toLowerCase() !== OWNER_USERNAME) {
          return interaction.reply({ content: '⛔ เฉพาะเจ้าของเว็บไซต์เท่านั้น', ephemeral: true });
        }
        const isApprove = id.startsWith('owner_approve_cmd_');
        const parts = id.replace(isApprove ? 'owner_approve_cmd_' : 'owner_reject_cmd_', '').split('_');
        const guildId = parts[0];
        const cmdId = parts.slice(1).join('_');
        const cfg = await getGuildConfig(guildId);
        const idx = (cfg.customCommands || []).findIndex((c) => c.id === cmdId);

        if (idx === -1) {
          return interaction.update({ content: '⚠️ ไม่พบคำสั่งนี้ในระบบแล้ว', components: [] });
        }

        if (isApprove) {
          cfg.customCommands[idx].approved = true;
          cfg.markModified('customCommands');
          await cfg.save();
          await syncGuildSlashCommands(guildId);
          await addGuildLog(guildId, `เจ้าของเว็บอนุมัติคำสั่ง ${cfg.customCommands[idx].trigger}`);
          return interaction.update({
            content: `✅ **อนุมัติคำสั่ง \`${cfg.customCommands[idx].trigger}\` เรียบร้อยแล้ว!**`,
            components: [],
          });
        } else {
          const removed = cfg.customCommands.splice(idx, 1)[0];
          cfg.markModified('customCommands');
          await cfg.save();
          return interaction.update({
            content: `❌ **ปฏิเสธคำสั่ง \`${removed.trigger}\` และลบออกแล้ว**`,
            components: [],
          });
        }
      }

      // ยืนยัน / ปฏิเสธสลิปโอนเงินใน DM
      if (id.startsWith('owner_approve_topup_') || id.startsWith('owner_reject_topup_')) {
        if (interaction.user.username.toLowerCase() !== OWNER_USERNAME) {
          return interaction.reply({ content: '⛔ เฉพาะเจ้าของเว็บไซต์เท่านั้น', ephemeral: true });
        }
        const isApprove = id.startsWith('owner_approve_topup_');
        const topupId = id.replace(isApprove ? 'owner_approve_topup_' : 'owner_reject_topup_', '');
        const t = await TopupModel.findOne({ id: topupId });
        if (!t || t.status !== 'pending') {
          return interaction.update({ content: '⚠️ รายการสลิปนี้ถูกดำเนินการไปแล้ว', components: [] });
        }

        if (isApprove) {
          t.status = 'approved';
          await t.save();

          const updatedUser = await UserModel.findOneAndUpdate(
            { id: t.userId },
            { $inc: { coins: Number(t.amount) } },
            { new: true }
          );

          // ส่ง DM แจ้งลูกค้าว่าเติมเงินเข้าเว็บแล้ว
          if (t.discordId) {
            client.users
              .fetch(t.discordId)
              .then((u) =>
                u.send(
                  `✅ แอดมินยืนยันสลิปจำนวน **${t.amount} เหรียญ** เรียบร้อยแล้ว! ยอดเหรียญปัจจุบันของคุณคือ **🪙 ${
                    updatedUser?.coins || t.amount
                  } เหรียญ** (สามารถเข้าใช้งานบนเว็บไซต์ได้ทันที)`
                )
              )
              .catch(() => {});
          }

          return interaction.update({
            content: `✅ **ยืนยันสลิปจำนวน ${t.amount} เหรียญ** ให้ผู้ใช้ \`${t.username}\` เรียบร้อยแล้ว (ยอดเงินเข้าบัญชีเว็บทันที)`,
            components: [],
          });
        } else {
          t.status = 'rejected';
          await t.save();

          if (t.discordId) {
            client.users
              .fetch(t.discordId)
              .then((u) => u.send(`❌ สลิปการโอนเงินจำนวน **${t.amount} บาท** ของคุณไม่ผ่านการตรวจสอบ กรุณาติดต่อแอดมิน`))
              .catch(() => {});
          }

          return interaction.update({
            content: `❌ **ปฏิเสธสลิปของ \`${t.username}\` เรียบร้อยแล้ว**`,
            components: [],
          });
        }
      }

      // ปุ่มรับ/ถอดยศ
      if (id.startsWith('role_toggle_') || id.startsWith('ai_role_')) {
        const roleId = id.replace('role_toggle_', '').replace('ai_role_', '');
        const role = interaction.guild.roles.cache.get(roleId);
        if (!role) return interaction.reply({ content: '❌ ไม่พบยศนี้ในเซิร์ฟเวอร์', ephemeral: true });
        if (interaction.member.roles.cache.has(roleId)) {
          await interaction.member.roles.remove(roleId);
          return interaction.reply({ content: `➖ ถอดยศ **${role.name}** ออกแล้ว`, ephemeral: true });
        } else {
          await interaction.member.roles.add(roleId);
          return interaction.reply({ content: `✅ มอบยศ **${role.name}** ให้คุณเรียบร้อยแล้ว`, ephemeral: true });
        }
      }

      // Ticket & Modals
      if (id === 'open_ticket_btn') {
        const ch = await interaction.guild.channels.create({
          name: `ticket-${interaction.user.username}`,
          type: ChannelType.GuildText,
          permissionOverwrites: [
            { id: interaction.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
          ],
        });
        const closeRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('close_ticket_btn').setLabel('🔒 ปิดห้อง Ticket').setStyle(ButtonStyle.Danger)
        );
        await ch.send({
          content: `สวัสดี <@${interaction.user.id}> ทีมงานจะเข้ามาตรวจสอบเรื่องร้องเรียนของคุณเร็วๆ นี้`,
          components: [closeRow],
        });
        return interaction.reply({ content: `✅ เปิดห้องร้องเรียนส่วนตัวแล้ว: <#${ch.id}>`, ephemeral: true });
      }

      if (id === 'close_ticket_btn') {
        await interaction.reply('🔒 กำลังปิดห้อง Ticket ใน 3 วินาที...');
        setTimeout(() => interaction.channel.delete().catch(() => {}), 3000);
        return;
      }

      if (id === 'open_report_modal') {
        const modal = new ModalBuilder().setCustomId('submit_report_modal').setTitle('รายงานผู้กระทำผิด');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('target_user')
              .setLabel('ชื่อผู้ใช้หรือ ID ผู้กระทำผิด')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('reason')
              .setLabel('รายละเอียดการกระทำผิด')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true)
          )
        );
        return interaction.showModal(modal);
      }

      if (id === 'open_staff_modal') {
        const modal = new ModalBuilder().setCustomId('submit_staff_modal').setTitle('แบบฟอร์มสมัครทีมงาน');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('position')
              .setLabel('ตำแหน่งที่ต้องการสมัคร')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('experience')
              .setLabel('อายุ / ประสบการณ์ / เหตุผลที่อยากเป็นทีมงาน')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true)
          )
        );
        return interaction.showModal(modal);
      }
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'role_dropdown_select') {
      const roleId = interaction.values[0];
      const role = interaction.guild.roles.cache.get(roleId);
      if (!role) return interaction.reply({ content: '❌ ไม่พบยศนี้', ephemeral: true });
      if (interaction.member.roles.cache.has(roleId)) {
        await interaction.member.roles.remove(roleId);
        return interaction.reply({ content: `➖ ถอดยศ **${role.name}** ออกแล้ว`, ephemeral: true });
      } else {
        await interaction.member.roles.add(roleId);
        return interaction.reply({ content: `✅ รับยศ **${role.name}** เรียบร้อยแล้ว`, ephemeral: true });
      }
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === 'submit_report_modal') {
        const target = interaction.fields.getTextInputValue('target_user');
        await addGuildLog(interaction.guild.id, `รายงานใหม่จาก ${interaction.user.tag} -> ${target}`);
        return interaction.reply({
          content: `✅ ส่งรายงานผู้กระทำผิด (**${target}**) เรียบร้อยแล้ว ทีมงานจะตรวจสอบทันที`,
          ephemeral: true,
        });
      }
      if (interaction.customId === 'submit_staff_modal') {
        const pos = interaction.fields.getTextInputValue('position');
        await addGuildLog(interaction.guild.id, `ใบสมัครทีมงานจาก ${interaction.user.tag} ตำแหน่ง ${pos}`);
        return interaction.reply({
          content: `✅ ส่งใบสมัครตำแหน่ง **${pos}** เรียบร้อยแล้ว ขอบคุณที่สนใจร่วมงานกับเรา!`,
          ephemeral: true,
        });
      }
    }
  } catch (err) {
    console.error('Interaction Error:', err);
  }
});

// ==================== Auth Middleware ====================
function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบด้วย Discord ก่อนใช้งาน' });
  }
  next();
}

function requireOwner(req, res, next) {
  if (!req.session.user || !isOwnerSession(req.session.user)) {
    return res.status(403).json({ error: '⛔ เฉพาะเจ้าของเว็บไซต์ (p.hxmster) เท่านั้น' });
  }
  next();
}

async function syncSessionUser(req) {
  if (!req.session.user) return null;
  try {
    const fresh = await UserModel.findOne({ discordId: req.session.user.discordId });
    if (fresh) {
      req.session.user = {
        id: fresh.id,
        username: fresh.username,
        discordId: fresh.discordId,
        discordUsername: fresh.discordUsername,
        avatar: fresh.avatar || '',
        coins: fresh.coins || 0,
        hasCreatorium: Boolean(fresh.hasCreatorium || isOwnerSession(fresh)),
        activeDiscount: fresh.activeDiscount || null,
        isOwner: isOwnerSession(fresh),
        guilds: req.session.user.guilds || [],
      };
    }
  } catch {}
  return req.session.user;
}

// ==================== Discord OAuth2 Auth Routes ====================
app.get('/api/me', async (req, res) => {
  const user = await syncSessionUser(req);
  res.json({
    loggedIn: Boolean(user),
    user: user || null,
    botStats: {
      online: client.isReady() && globalBotOnline,
      guilds: client.guilds.cache.size,
      users: client.guilds.cache.reduce((a, g) => a + (g.memberCount || 0), 0),
      ping: client.ws.ping || 24,
    },
    inviteUrl: process.env.CLIENT_ID
      ? `https://discord.com/api/oauth2/authorize?client_id=${process.env.CLIENT_ID}&permissions=8&scope=bot%20applications.commands`
      : '#',
  });
});

app.get('/auth/discord', (req, res) => {
  if (!process.env.CLIENT_ID) {
    return res.status(500).send('ยังไม่ได้ตั้งค่า CLIENT_ID ใน Environment Variables');
  }
  const redirectUri = encodeURIComponent(`${BASE_URL}/auth/discord/callback`);
  const url = `https://discord.com/api/oauth2/authorize?client_id=${process.env.CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&scope=identify%20guilds`;
  res.redirect(url);
});

app.get('/auth/discord/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) return res.redirect('/');

  try {
    const tokenRes = await axios.post(
      'https://discord.com/api/oauth2/token',
      new URLSearchParams({
        client_id: process.env.CLIENT_ID,
        client_secret: process.env.CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${BASE_URL}/auth/discord/callback`,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
    );

    const accessToken = tokenRes.data.access_token;
    const [userRes, guildsRes] = await Promise.all([
      axios.get('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeout: 10000,
      }),
      axios.get('https://discord.com/api/users/@me/guilds', {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeout: 10000,
      }),
    ]);

    const dUser = userRes.data;
    const account = await getOrCreateDiscordAccount(dUser);
    const adminGuilds = (guildsRes.data || []).filter((g) => (BigInt(g.permissions) & 0x8n) === 0x8n);

    req.session.user = {
      id: account.id,
      username: account.username,
      discordId: account.discordId,
      discordUsername: account.discordUsername,
      avatar: account.avatar,
      coins: account.coins || 0,
      hasCreatorium: Boolean(account.hasCreatorium || isOwnerSession(account)),
      activeDiscount: account.activeDiscount || null,
      isOwner: isOwnerSession(account),
      guilds: adminGuilds,
    };

    res.redirect('/');
  } catch (err) {
    console.error('Discord OAuth2 Error:', err.response?.data || err.message);
    res.redirect('/?authError=1');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// ==================== Shop & Redeem Code Routes ====================
app.post('/api/codes/redeem', requireLogin, async (req, res) => {
  const cleanCode = String(req.body.code || '').trim().toUpperCase();
  if (!cleanCode) return res.status(400).json({ error: 'กรุณากรอกโค้ด' });

  const target = await CodeModel.findOne({ code: cleanCode });
  if (!target) return res.status(404).json({ error: 'ไม่พบโค้ดนี้ในระบบ' });

  const userId = req.session.user.id;
  if (target.usedBy.length >= target.maxUses) {
    return res.status(400).json({ error: 'โค้ดนี้ถูกใช้งานครบตามจำนวนที่กำหนดแล้ว' });
  }
  if (target.usedBy.includes(userId)) {
    return res.status(400).json({ error: 'คุณเคยใช้โค้ดนี้ไปแล้ว' });
  }

  const user = await UserModel.findOne({ id: userId });
  if (!user) return res.status(404).json({ error: 'ไม่พบบัญชีผู้ใช้' });

  target.usedBy.push(user.id);
  await target.save();

  if (target.type === 'coins') {
    user.coins = (user.coins || 0) + target.value;
    await user.save();
    req.session.user.coins = user.coins;

    return res.json({
      ok: true,
      type: 'coins',
      coins: user.coins,
      message: `🎉 แลกรับโค้ดสำเร็จ! ได้รับ ${target.value} เหรียญฟรี`,
    });
  } else {
    user.activeDiscount = {
      code: target.code,
      amount: target.value,
    };
    await user.save();
    req.session.user.activeDiscount = user.activeDiscount;

    return res.json({
      ok: true,
      type: 'discount',
      discount: user.activeDiscount,
      message: `🎟️ เก็บโค้ดส่วนลด ${target.value} เหรียญเรียบร้อย! ระบบจะหักให้อัตโนมัติเมื่อกดซื้อ CREATORIUM`,
    });
  }
});

app.post('/api/shop/buy-creatorium', requireLogin, async (req, res) => {
  const user = await UserModel.findOne({ id: req.session.user.id });
  if (!user) return res.status(404).json({ error: 'ไม่พบบัญชีผู้ใช้' });
  if (user.hasCreatorium) return res.status(400).json({ error: 'คุณมีแพ็กเกจ CREATORIUM อยู่แล้ว' });

  const basePrice = 199;
  const discountAmount = user.activeDiscount ? Number(user.activeDiscount.amount) : 0;
  const finalPrice = Math.max(0, basePrice - discountAmount);

  if ((user.coins || 0) < finalPrice) {
    return res.status(400).json({
      error: `เหรียญไม่เพียงพอ (ต้องใช้ ${finalPrice} เหรียญ — เติมเหรียญผ่านคำสั่ง /topup-bank หรือ /topup-truemoney ใน Discord)`,
    });
  }

  user.coins -= finalPrice;
  user.hasCreatorium = true;
  user.activeDiscount = null;
  await user.save();
  await syncSessionUser(req);

  res.json({
    ok: true,
    user: req.session.user,
    message:
      discountAmount > 0
        ? `🎉 สั่งซื้อ CREATORIUM สำเร็จ! (ใช้โค้ดส่วนลด -${discountAmount} เหรียญ จ่ายจริง ${finalPrice} เหรียญ)`
        : '🎉 สั่งซื้อแพ็กเกจ CREATORIUM สำเร็จ! ปลดล็อคระบบสร้างคำสั่งด้วย AI เรียบร้อยแล้ว',
  });
});

// ==================== Guild & Bot Management Routes ====================
app.get('/api/guilds', requireLogin, (req, res) => {
  const userGuilds = req.session.user.guilds || [];
  const botGuildIds = new Set(client.guilds.cache.keys());

  if (userGuilds.length === 0 && isOwnerSession(req.session.user)) {
    const list = Array.from(client.guilds.cache.values()).map((g) => ({
      id: g.id,
      name: g.name,
      icon: g.iconURL(),
      hasBot: true,
      memberCount: g.memberCount,
    }));
    return res.json({ guilds: list });
  }

  const list = userGuilds.map((g) => ({
    id: g.id,
    name: g.name,
    icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png` : null,
    hasBot: botGuildIds.has(g.id),
  }));
  res.json({ guilds: list });
});

app.get('/api/guilds/:guildId/data', requireLogin, async (req, res) => {
  const { guildId } = req.params;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: 'บอทยังไม่ได้อยู่ในเซิร์ฟเวอร์นี้' });

  const cfg = await getGuildConfig(guildId);
  await guild.members.fetch({ limit: 100 }).catch(() => {});

  const channels = guild.channels.cache
    .filter((c) => c.type === ChannelType.GuildText)
    .map((c) => ({ id: c.id, name: c.name }));

  const roles = guild.roles.cache
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, name: r.name, color: r.hexColor, permissions: r.permissions.bitfield.toString() }));

  const members = guild.members.cache
    .filter((m) => !m.user.bot)
    .map((m) => ({
      id: m.id,
      username: m.user.username,
      displayName: m.displayName,
      roles: m.roles.cache.map((r) => r.id),
    }));

  res.json({
    guild: {
      id: guild.id,
      name: guild.name,
      memberCount: guild.memberCount,
      channelCount: channels.length,
      roleCount: roles.length,
      ping: client.ws.ping || 24,
      paused: cfg.paused,
    },
    channels,
    roles,
    members,
    logs: cfg.logs,
    customCommands: cfg.customCommands,
  });
});

app.post('/api/guilds/:guildId/control', requireLogin, async (req, res) => {
  const { guildId } = req.params;
  const { action } = req.body;
  const cfg = await getGuildConfig(guildId);
  if (action === 'pause') cfg.paused = true;
  if (action === 'resume' || action === 'restart') cfg.paused = false;
  await cfg.save();
  await addGuildLog(guildId, `สั่งควบคุมบอท: ${action.toUpperCase()}`);
  res.json({ ok: true, paused: cfg.paused });
});

app.post('/api/guilds/:guildId/announce', requireLogin, async (req, res) => {
  const { guildId } = req.params;
  const { channelId, message } = req.body;
  const guild = client.guilds.cache.get(guildId);
  const channel = guild?.channels.cache.get(channelId);
  if (!channel) return res.status(400).json({ error: 'ไม่พบห้องแชทปลายทาง' });

  await channel.send(message);
  await addGuildLog(guildId, `ส่งประกาศไปที่ #${channel.name}`);
  res.json({ ok: true, message: 'ส่งประกาศเข้าห้องแชทสำเร็จ!' });
});

app.post('/api/guilds/:guildId/roles/create', requireLogin, async (req, res) => {
  const { guildId } = req.params;
  const { name, color } = req.body;
  const guild = client.guilds.cache.get(guildId);
  if (!guild || !name) return res.status(400).json({ error: 'ข้อมูลไม่ครบถ้วน' });

  const role = await guild.roles.create({
    name: name.trim(),
    color: color || '#ffffff',
  });
  await addGuildLog(guildId, `สร้างยศใหม่ @${role.name}`);
  res.json({ ok: true, message: `สร้างยศ @${role.name} สำเร็จ!` });
});

app.post('/api/guilds/:guildId/roles/member-action', requireLogin, async (req, res) => {
  const { guildId } = req.params;
  const { memberId, roleId, action } = req.body;
  const guild = client.guilds.cache.get(guildId);
  const member = await guild?.members.fetch(memberId).catch(() => null);
  if (!member || !roleId) return res.status(400).json({ error: 'ไม่พบสมาชิกหรือยศ' });

  if (action === 'add') await member.roles.add(roleId);
  if (action === 'remove') await member.roles.remove(roleId);
  await addGuildLog(guildId, `${action === 'add' ? 'มอบยศให้' : 'ถอดยศจาก'} ${member.user.username}`);
  res.json({ ok: true, message: 'อัปเดตยศสมาชิกเรียบร้อย!' });
});

app.post('/api/guilds/:guildId/commands/:cmdName', requireLogin, async (req, res) => {
  const { guildId, cmdName } = req.params;
  const body = req.body;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return res.status(404).json({ error: 'ไม่พบเซิร์ฟเวอร์' });

  try {
    if (cmdName === 'manage-user') {
      const member = await guild.members.fetch(body.memberId);
      if (body.subAction === 'add_role' && body.roleId) await member.roles.add(body.roleId);
      if (body.subAction === 'remove_role' && body.roleId) await member.roles.remove(body.roleId);
      if (body.subAction === 'timeout') await member.timeout(10 * 60 * 1000, body.reason || 'Admin Action');
      if (body.subAction === 'kick') await member.kick(body.reason || 'Admin Action');
      if (body.subAction === 'ban') await member.ban({ reason: body.reason || 'Admin Action' });
      if (body.subAction === 'dm') await member.send(`⚠️ แจ้งเตือนจากทีมงาน **${guild.name}**: ${body.reason || ''}`);
      await addGuildLog(guildId, `จัดการผู้ใช้ ${member.user.username} (${body.subAction})`);
      return res.json({ ok: true, message: `ดำเนินการกับ ${member.user.username} สำเร็จ!` });
    }

    if (cmdName === 'setup_buttons') {
      const ch = guild.channels.cache.get(body.channelId);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`role_toggle_${body.roleId}`)
          .setLabel(body.buttonLabel || 'กดเพื่อรับยศ')
          .setStyle(ButtonStyle.Secondary)
      );
      await ch.send({
        embeds: [
          new EmbedBuilder()
            .setTitle(body.title || '🎭 กดปุ่มเพื่อรับยศ')
            .setDescription(body.description || 'คลิกปุ่มด้านล่างเพื่อรับหรือถอดยศอัตโนมัติ')
            .setColor('#ffffff'),
        ],
        components: [row],
      });
      return res.json({ ok: true, message: 'ส่งปุ่มกดรับยศลงห้องแชทแล้ว!' });
    }

    if (cmdName === 'setup_dropdown') {
      const ch = guild.channels.cache.get(body.channelId);
      const roleIds = Array.isArray(body.roleIds) ? body.roleIds : [body.roleId];
      const options = roleIds
        .map((id) => guild.roles.cache.get(id))
        .filter(Boolean)
        .map((r) => ({ label: r.name, value: r.id, description: `เลือกเพื่อรับ/ถอดยศ ${r.name}` }));

      const menu = new StringSelectMenuBuilder()
        .setCustomId('role_dropdown_select')
        .setPlaceholder('เลือกยศที่ต้องการ...')
        .addOptions(options);

      await ch.send({
        embeds: [
          new EmbedBuilder()
            .setTitle(body.title || '📋 เลือกยศจากเมนูด้านล่าง')
            .setDescription('เลือกยศที่คุณต้องการได้ทันที')
            .setColor('#ffffff'),
        ],
        components: [new ActionRowBuilder().addComponents(menu)],
      });
      return res.json({ ok: true, message: 'ส่งเมนู Dropdown เลือกยศแล้ว!' });
    }

    if (cmdName === 'setup-ticket') {
      const ch = guild.channels.cache.get(body.channelId);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('open_ticket_btn')
          .setLabel('📩 เปิดห้องร้องเรียน (Ticket)')
          .setStyle(ButtonStyle.Primary)
      );
      await ch.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('🎫 ศูนย์รับเรื่องร้องเรียน & ติดต่อทีมงาน')
            .setDescription('กดปุ่มด้านล่างเพื่อเปิดห้องสนทนาส่วนตัวกับแอดมิน')
            .setColor('#ffffff'),
        ],
        components: [row],
      });
      return res.json({ ok: true, message: 'สร้างปุ่มเปิด Ticket สำเร็จ!' });
    }

    if (cmdName === 'setup-report') {
      const ch = guild.channels.cache.get(body.channelId);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('open_report_modal')
          .setLabel('🚨 รายงานผู้กระทำผิด')
          .setStyle(ButtonStyle.Danger)
      );
      await ch.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('🛡️ ระบบรายงานผู้กระทำผิด')
            .setDescription('พบเห็นผู้ทำผิดกฎ กดปุ่มด้านล่างเพื่อส่งรายงานให้แอดมินทันที')
            .setColor('#ffffff'),
        ],
        components: [row],
      });
      return res.json({ ok: true, message: 'สร้างปุ่มรายงานผู้กระทำผิดแล้ว!' });
    }

    if (cmdName === 'setup-staff-apply') {
      const ch = guild.channels.cache.get(body.channelId);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('open_staff_modal')
          .setLabel('📝 กรอกใบสมัครทีมงาน')
          .setStyle(ButtonStyle.Success)
      );
      await ch.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('📋 เปิดรับสมัครทีมงาน')
            .setDescription(body.description || 'กดปุ่มด้านล่างเพื่อกรอกใบสมัครเข้าร่วมทีมงาน')
            .setColor('#ffffff'),
        ],
        components: [row],
      });
      return res.json({ ok: true, message: 'ส่งปุ่มสมัครทีมงานสำเร็จ!' });
    }

    if (cmdName === 'setup-boost' || cmdName === 'test-boost') {
      const cfg = await getGuildConfig(guildId);
      if (cmdName === 'setup-boost') {
        cfg.boostChannelId = body.channelId;
        cfg.boostMessage = body.message || cfg.boostMessage;
        await cfg.save();
        return res.json({ ok: true, message: 'บันทึกการตั้งค่า Server Boost แล้ว!' });
      } else {
        const ch = guild.channels.cache.get(body.channelId || cfg.boostChannelId);
        if (!ch) return res.status(400).json({ error: 'กรุณาเลือกห้องแจ้งเตือน Boost ก่อน' });
        await ch.send(
          (cfg.boostMessage || '🚀 ขอบคุณ {user} ที่ช่วย Boost {server}!')
            .replace(/{user}/g, `<@${body.memberId || guild.ownerId}>`)
            .replace(/{server}/g, guild.name)
        );
        return res.json({ ok: true, message: 'ส่งข้อความทดสอบ Boost สำเร็จ!' });
      }
    }

    res.json({ ok: true, message: 'ดำเนินการเรียบร้อย' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Universal AI Command Engine (CREATORIUM) ====================
app.post('/api/guilds/:guildId/ai-commands/generate', requireLogin, async (req, res) => {
  const user = await syncSessionUser(req);
  if (!user.hasCreatorium && !user.isOwner) {
    return res.status(403).json({
      error: '🔒 ระบบสร้างคำสั่งด้วย AI สงวนสิทธิ์เฉพาะผู้ที่มีแพ็กเกจ CREATORIUM (กรุณาซื้อในหน้าร้านค้า)',
    });
  }

  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: 'กรุณาพิมพ์ความต้องการของคำสั่ง' });

  const systemPrompt = `คุณคือผู้เชี่ยวชาญการเขียนโค้ดบอท Discord.js v14
แปลงคำอธิบายภาษาไทยของผู้ใช้เป็น JSON โครงสร้างคำสั่งบอทที่รันได้จริง 100%
ตอบกลับเป็น JSON เท่านั้น ห้ามมี Markdown:
{
  "trigger": "/ชื่อคำสั่ง หรือ !ชื่อคำสั่ง",
  "description": "คำอธิบายคำสั่งสั้นๆ",
  "replyType": "embed หรือ text",
  "content": "ข้อความตอบกลับ",
  "embed": { "title": "หัวข้อ", "description": "เนื้อหา", "color": "#ffffff", "footer": "CREATORIUM AI" },
  "slashOptions": [
    { "name": "option_name", "description": "คำอธิบาย", "type": "string|user|channel|role", "required": true }
  ],
  "executionCode": "โค้ด JavaScript (async) ที่ใช้ตัวแปร client, guild, channel, user, member, args, interaction, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, reply ได้โดยตรง และ return true; หากจัดการตอบกลับเองแล้ว"
}`;

  try {
    if (!process.env.OPENROUTER_API_KEY) {
      const isSlash = prompt.includes('/');
      const trigger = isSlash ? '/custom' : '!custom';
      return res.json({
        draft: {
          trigger,
          description: prompt.slice(0, 80),
          replyType: 'embed',
          content: prompt,
          embed: {
            title: `⚡ ${trigger}`,
            description: prompt,
            color: '#ffffff',
            footer: 'CREATORIUM AI Engine',
          },
          slashOptions: [],
          executionCode: `await reply({ embeds: [new EmbedBuilder().setTitle('${trigger}').setDescription(${JSON.stringify(prompt)}).setColor('#ffffff')] });
return true;`,
        },
      });
    }

    const aiRes = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: 'google/gemini-2.0-flash-001',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
        temperature: 0.3,
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
        },
      }
    );

    let raw = aiRes.data.choices[0].message.content.trim();
    raw = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const draft = JSON.parse(raw);
    res.json({ draft });
  } catch (err) {
    res.status(500).json({ error: `AI สร้างคำสั่งไม่สำเร็จ: ${err.message}` });
  }
});

app.post('/api/guilds/:guildId/custom-commands', requireLogin, async (req, res) => {
  const user = await syncSessionUser(req);
  if (!user.hasCreatorium && !user.isOwner) {
    return res.status(403).json({ error: '🔒 กรุณาปลดล็อคแพ็กเกจ CREATORIUM ก่อนสร้างคำสั่ง' });
  }

  const { guildId } = req.params;
  const body = req.body;
  const cleanTrigger = (body.trigger || '').trim();
  if (!cleanTrigger || (!cleanTrigger.startsWith('/') && !cleanTrigger.startsWith('!'))) {
    return res.status(400).json({ error: 'ชื่อคำสั่งต้องขึ้นต้นด้วย / หรือ ! เท่านั้น' });
  }

  const cfg = await getGuildConfig(guildId);
  const isOwner = isOwnerSession(user);
  const newCmd = {
    id: 'cmd_' + Date.now(),
    trigger: cleanTrigger,
    description: body.description || 'คำสั่งที่สร้างด้วย AI',
    replyType: body.replyType || 'embed',
    slashOptions: Array.isArray(body.slashOptions) ? body.slashOptions : [],
    executionCode: body.executionCode || '',
    content: body.content || '',
    embed: body.embed || null,
    grantRoleId: body.grantRoleId || '',
    button: body.button || { enabled: false },
    adminOnly: Boolean(body.adminOnly),
    deleteUserMessage: Boolean(body.deleteUserMessage),
    createdBy: user.username,
    approved: isOwner,
    createdAt: new Date().toISOString(),
  };

  cfg.customCommands.unshift(newCmd);
  cfg.markModified('customCommands');
  await cfg.save();

  if (isOwner) {
    await syncGuildSlashCommands(guildId);
    return res.json({
      ok: true,
      commands: cfg.customCommands,
      message: `✅ สร้างและเปิดใช้งานคำสั่ง ${cleanTrigger} ทันที!`,
    });
  }

  const guildName = client.guilds.cache.get(guildId)?.name || guildId;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`owner_approve_cmd_${guildId}_${newCmd.id}`)
      .setLabel('✅ อนุมัติคำสั่งนี้')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`owner_reject_cmd_${guildId}_${newCmd.id}`)
      .setLabel('❌ ไม่อนุมัติ')
      .setStyle(ButtonStyle.Danger)
  );

  await notifyOwnerDM({
    embeds: [
      new EmbedBuilder()
        .setTitle('🤖 มีคำขอสร้างคำสั่ง AI ใหม่รออนุมัติ')
        .addFields(
          { name: 'คำสั่ง', value: `\`${cleanTrigger}\``, inline: true },
          { name: 'ผู้สร้าง', value: user.username, inline: true },
          { name: 'เซิร์ฟเวอร์', value: guildName, inline: true },
          { name: 'รายละเอียด', value: newCmd.description },
          {
            name: 'โค้ดการทำงาน (AI Logic)',
            value: '```js\n' + (newCmd.executionCode || '// Standard Reply').slice(0, 900) + '\n```',
          }
        )
        .setColor('#ffffff')
        .setTimestamp(),
    ],
    components: [row],
  });

  res.json({
    ok: true,
    commands: cfg.customCommands,
    message: `⏳ ส่งคำสั่ง ${cleanTrigger} ไปยัง DM ของเจ้าของเว็บไซต์ (p.hxmster) เพื่ออนุมัติแล้ว!`,
  });
});

app.delete('/api/guilds/:guildId/custom-commands/:cmdId', requireLogin, async (req, res) => {
  const { guildId, cmdId } = req.params;
  const cfg = await getGuildConfig(guildId);
  cfg.customCommands = (cfg.customCommands || []).filter((c) => c.id !== cmdId);
  cfg.markModified('customCommands');
  await cfg.save();
  await syncGuildSlashCommands(guildId);
  res.json({ ok: true, commands: cfg.customCommands });
});

// ==================== Owner Backoffice APIs (เฉพาะ p.hxmster เท่านั้น) ====================
app.get('/api/owner/overview', requireOwner, async (req, res) => {
  const users = await UserModel.find({});
  const topups = await TopupModel.find({}).sort({ _id: -1 }).limit(30);
  const guildsAll = await GuildModel.find({});
  const botState = await getGlobalBotState();

  const pendingCommands = [];
  for (const cfg of guildsAll) {
    const guildName = client.guilds.cache.get(cfg.guildId)?.name || cfg.guildId;
    for (const cmd of cfg.customCommands || []) {
      if (!cmd.approved) {
        pendingCommands.push({ ...cmd, guildId: cfg.guildId, guildName });
      }
    }
  }

  res.json({
    botState,
    users: users.map((u) => ({
      id: u.id,
      discordId: u.discordId,
      username: u.username,
      coins: u.coins || 0,
      hasCreatorium: Boolean(u.hasCreatorium),
    })),
    topups,
    pendingCommands,
  });
});

app.post('/api/owner/bot-presence', requireOwner, async (req, res) => {
  const { isOnline, status, activityType, activityText } = req.body;
  const state = await getGlobalBotState();

  if (typeof isOnline === 'boolean') state.isOnline = isOnline;
  if (status) state.status = status;
  if (activityType) state.activityType = activityType;
  if (typeof activityText === 'string') state.activityText = activityText.trim();

  await state.save();
  await applyBotPresenceFromDB();

  res.json({
    ok: true,
    message:
      typeof isOnline === 'boolean'
        ? isOnline
          ? '🟢 เปิดใช้งานบอทออนไลน์เรียบร้อยแล้ว'
          : '🔴 ปิดการใช้งานบอท (Offline) เรียบร้อยแล้ว'
        : '✅ บันทึกสถานะและ Bio ของบอทเรียบร้อยแล้ว',
  });
});

app.post('/api/owner/commands/:guildId/:cmdId/decision', requireOwner, async (req, res) => {
  const { guildId, cmdId } = req.params;
  const { approve } = req.body;
  const cfg = await getGuildConfig(guildId);
  const idx = (cfg.customCommands || []).findIndex((c) => c.id === cmdId);
  if (idx === -1) return res.status(404).json({ error: 'ไม่พบคำสั่ง' });

  if (approve) {
    cfg.customCommands[idx].approved = true;
    cfg.markModified('customCommands');
    await cfg.save();
    await syncGuildSlashCommands(guildId);
    res.json({ ok: true, message: '✅ อนุมัติและเปิดใช้งานคำสั่งเรียบร้อย!' });
  } else {
    cfg.customCommands.splice(idx, 1);
    cfg.markModified('customCommands');
    await cfg.save();
    res.json({ ok: true, message: '❌ ปฏิเสธและลบคำสั่งแล้ว' });
  }
});

app.post('/api/owner/topups/:topupId/decision', requireOwner, async (req, res) => {
  const { topupId } = req.params;
  const { approve } = req.body;
  const t = await TopupModel.findOne({ id: topupId });
  if (!t) return res.status(404).json({ error: 'ไม่พบรายการ' });

  if (approve && t.status === 'pending') {
    t.status = 'approved';
    await t.save();
    await UserModel.updateOne({ id: t.userId }, { $inc: { coins: Number(t.amount) } });
  } else {
    t.status = 'rejected';
    await t.save();
  }
  res.json({ ok: true, message: approve ? '✅ ยืนยันสลิปเติมเงินเรียบร้อย' : '❌ ปฏิเสธสลิปเติมเงินแล้ว' });
});

app.post('/api/owner/users/:userId/update', requireOwner, async (req, res) => {
  const { userId } = req.params;
  const { coins, hasCreatorium } = req.body;
  const u = await UserModel.findOne({ id: userId });
  if (!u) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });

  if (coins !== undefined) u.coins = Number(coins);
  if (hasCreatorium !== undefined) u.hasCreatorium = Boolean(hasCreatorium);
  await u.save();
  res.json({ ok: true, message: `✅ อัปเดตข้อมูลของ ${u.username} เรียบร้อยแล้ว` });
});

app.get('/api/owner/codes', requireOwner, async (req, res) => {
  const codes = await CodeModel.find({}).sort({ _id: -1 });
  res.json({ codes });
});

app.post('/api/owner/codes', requireOwner, async (req, res) => {
  const { code, type, value, maxUses } = req.body;
  const cleanCode = String(code || '').trim().toUpperCase();

  if (!cleanCode) return res.status(400).json({ error: 'กรุณาระบุชื่อโค้ด' });
  if (!['coins', 'discount'].includes(type)) {
    return res.status(400).json({ error: 'กรุณาเลือกหมวดหมู่โค้ดให้ถูกต้อง' });
  }

  const numValue = Number(value);
  const numMaxUses = Number(maxUses);
  if (!numValue || numValue <= 0) return res.status(400).json({ error: 'กรุณาระบุจำนวนเหรียญหรือส่วนลดให้ถูกต้อง' });
  if (!numMaxUses || numMaxUses <= 0) return res.status(400).json({ error: 'กรุณาระบุจำนวนครั้งที่ใช้งานได้' });

  const exists = await CodeModel.findOne({ code: cleanCode });
  if (exists) {
    return res.status(400).json({ error: 'มีโค้ดชื่อนี้อยู่ในระบบแล้ว' });
  }

  const newCode = await CodeModel.create({
    id: 'code_' + Date.now(),
    code: cleanCode,
    type,
    value: numValue,
    maxUses: numMaxUses,
    usedBy: [],
  });

  res.json({ ok: true, message: `✅ สร้างโค้ด ${cleanCode} เรียบร้อยแล้ว`, code: newCode });
});

app.delete('/api/owner/codes/:codeId', requireOwner, async (req, res) => {
  const { codeId } = req.params;
  await CodeModel.deleteOne({ id: codeId });
  res.json({ ok: true, message: '🗑️ ลบโค้ดเรียบร้อยแล้ว' });
});

// ==================== Start Server ====================
if (process.env.BOT_TOKEN) {
  client.login(process.env.BOT_TOKEN).catch((err) => {
    console.error('❌ Bot Login Failed:', err.message);
  });
}

app.listen(PORT, () => {
  console.log(`🚀 Server running on ${BASE_URL}`);
});
