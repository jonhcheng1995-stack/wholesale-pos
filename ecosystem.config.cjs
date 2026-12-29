module.exports = {
  apps: [
    {
      name: 'wholesale-pos',
      script: './src/server.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '180M',
      node_args: '--max-old-space-size=160',
      env: {
        NODE_ENV: 'production',
        TZ: 'Asia/Shanghai',
      },
      out_file: './logs/out.log',
      error_file: './logs/error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
