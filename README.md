# Discord Bot Dashboard & CREATORIUM AI Engine

ระบบเว็บไซต์ควบคุมบอท Discord แบบครบวงจร (โทนสี Monochrome ขาว-ดำ-เทา) พร้อมระบบสมาชิก เติมเงิน ร้านค้า CREATORIUM และ AI สร้างคำสั่งจริง (`/` และ `!`)

## โครงสร้างไฟล์โปรเจกต์
```text
├── server.js          # Backend API, Discord Bot, OAuth2, ระบบสมาชิก/เติมเงิน/ร้านค้า และ AI Command Engine
├── package.json       # รายการ Dependencies
├── .env.example       # ตัวอย่างการตั้งค่า Environment Variables
├── README.md          # คู่มือการติดตั้ง
└── public/
    ├── index.html     # หน้าเว็บไซต์หลัก (Landing, Login/Register, Topup, Shop, Dashboard, Owner Admin)
    ├── style.css      # ธีมสี Monochrome ขาว-ดำ-เทา รองรับทั้งคอมพิวเตอร์และมือถือ
    └── script.js      # ระบบเชื่อมต่อ API, จัดการ UI และตัวแก้ไขโค้ดคำสั่ง AI
```

## วิธีติดตั้งและใช้งาน (วางแทนที่โปรเจกต์เดิมได้ทันที)
1. แตกไฟล์ ZIP นี้แล้วนำไฟล์ทั้งหมดไปวางทับในโฟลเดอร์โปรเจกต์เดิม (หรืออัปโหลดขึ้น GitHub Repository)
2. ตั้งค่า **Environment Variables** (ใน `.env` หรือบน Railway / Render):
   - `BOT_TOKEN`: โทเคนของบอท Discord
   - `CLIENT_ID`: Application ID จาก Discord Developer Portal
   - `CLIENT_SECRET`: Client Secret จาก Discord Developer Portal
   - `BASE_URL`: ลิงก์เว็บไซต์ของคุณ (เช่น `https://your-app.up.railway.app` **ห้ามมี `/` ปิดท้าย**)
   - `SESSION_SECRET`: ข้อความสุ่มยาวๆ สำหรับเข้ารหัส Session
   - `OPENROUTER_API_KEY`: API Key สำหรับให้ AI สร้างโค้ดคำสั่ง
   - `OWNER_DISCORD_USERNAME`: `p.hxmster`
3. ใน **Discord Developer Portal > OAuth2 > Redirects** เพิ่มลิงก์:
   `https://your-domain.com/auth/discord/callback`
4. ใน **Discord Developer Portal > Bot** เปิดใช้งาน **Privileged Gateway Intents** ทั้ง 3 ตัว (`Presence Intent`, `Server Members Intent`, `Message Content Intent`)
