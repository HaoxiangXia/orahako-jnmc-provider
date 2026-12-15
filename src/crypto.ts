import CryptoJS from "crypto-js"

/**
 * 济宁医学院乘方教务登录加密：
 * 使用 4 位验证码重复拼接 4 次（16 字节）作为 AES-128-ECB 密钥，Pkcs7 填充，输出小写 Hex 字符串。
 */
export function encryptJnmcPassword(password: string, verifycode: string): string {
  const normalizedCode = verifycode.trim()
  const key = CryptoJS.enc.Utf8.parse(normalizedCode.repeat(4))
  const srcs = CryptoJS.enc.Utf8.parse(password)
  const encrypted = CryptoJS.AES.encrypt(srcs, key, {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  })
  return encrypted.ciphertext.toString()
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}
