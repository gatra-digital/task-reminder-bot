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
      },
      time: true,
    },
  ],
};
