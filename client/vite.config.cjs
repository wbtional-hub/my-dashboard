// client/vite.config.cjs
const { defineConfig } = require('vite')
const vue = require('@vitejs/plugin-vue')
const path = require('path')

module.exports = defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      // 这里改到你现有的目录：../server/config
      '@shared': path.resolve(__dirname, '../server/config')
    }
  },
  server: {
    // 允许读取上一级以及 server 目录（Windows 下需要）
    fs: {
      allow: [
        path.resolve(__dirname, '..'),
        path.resolve(__dirname, '../server'),
        path.resolve(__dirname, '../server/config')
      ]
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3006',
        changeOrigin: true
      }
    }
  }
})
