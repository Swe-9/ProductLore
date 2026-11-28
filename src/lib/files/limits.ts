/** Upload limits, shared by the browser pickers and the server extractor. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`

/** A readable reason the file can't be uploaded, or null if it is fine. Checked before anything is sent. */
export function checkUpload(file: { name: string; size: number }): string | null {
  if (file.size === 0) return `“${file.name}” is empty. Choose a file with some content.`
  const image = IMAGE_EXT.test(file.name)
  const max = image ? MAX_IMAGE_BYTES : MAX_UPLOAD_BYTES
  if (file.size > max) return `“${file.name}” is ${mb(file.size)}. ${image ? 'Images' : 'Files'} must be under ${mb(max).replace('.0', '')}.`
  return null
}
