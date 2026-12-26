// ตั้งค่าหน้า Dashboard
window.PWA_CONFIG = {
  stationName: 'จุดวัด PWA16517',

  // ที่เก็บข้อมูล (ต้องตรงกับ config.h ของ ESP32)
  owner:  'pwaworapot16517-bit',
  repo:   'PWA16517-data',
  branch: 'main',

  // ค่าสดจาก ESP32 ผ่าน MQTT (topic ต้องตรงกับ MQTT_TOPIC ใน config.h)
  // เป็นเซิร์ฟเวอร์สาธารณะ ค่าสดจึงใช้ดูเท่านั้น ไม่รวมในสถิติและ CSV
  live: { url: 'wss://broker.hivemq.com:8884/mqtt', topic: 'pwa16517/7f13f0df/live' },

  // วันแรกที่เริ่มเก็บข้อมูล (ค.ศ.-เดือน-วัน) ใช้กับปุ่ม "ทั้งหมด"
  startDate: '2026-12-26',

  // ต้องตรงกับ LOG_INTERVAL_MIN, PRESSURE_LOW_BAR, PRESSURE_HIGH_BAR ใน config.h
  intervalMin: 5,
  lowBar:  1.0,
  highBar: 8.0,

  fullScaleBar: 12,     // 1.2 MPa
  staleMinutes: 20,     // ไม่มีข้อมูลใหม่เกินกี่นาที จึงถือว่าขาดการติดต่อ
  refreshSeconds: 120   // อย่าตั้งต่ำกว่า 120 (GitHub จำกัด 60 ครั้ง/ชั่วโมงต่อ IP)
};
