// pm2 start ecosystem.config.cjs
// .cjs karena package.json memakai "type": "module" (pm2 butuh CommonJS).
module.exports = {
  apps: [
    {
      name: "task-reminder-bot",
      script: "dist/index.js",
      cwd: __dirname, // .env dibaca dari folder ini
      // WAJIB 1 instance, mode fork: 2 instance = error 409 dari Telegram + pengingat terkirim dobel
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "300M",
      kill_timeout: 10000, // beri waktu bot.stop() & tutup koneksi DB
      env: {
        NODE_ENV: "production",
        // Node 20+ membatasi tiap percobaan koneksi 250 ms; ke api.telegram.org dari Indonesia
        // itu terlalu pendek -> ETIMEDOUT dan bot macet setelah migrasi (curl tetap bisa).
        NODE_OPTIONS: "--network-family-autoselection-attempt-timeout=5000",
      },
      time: true,
    },
  ],
};
