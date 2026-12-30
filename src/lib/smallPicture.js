import sharp from "sharp"

// Email Desk can't load pictures from other addresses, so it gets a small copy of the
// picture Dalen saved for a contact: square, sharp at 92 px on a Retina screen.
export async function smallPicture(url, load = fetch) {
  const res = await load(url, { cache: "no-store", signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`answered ${res.status}`)
  const small = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize(184, 184, { fit: "cover", position: "top" })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer()
  return "data:image/jpeg;base64," + small.toString("base64")
}

export async function copyPictures(jobs, load) {
  const out = []
  for (let i = 0; i < jobs.length; i += 10) {
    out.push(...await Promise.all(jobs.slice(i, i + 10).map(async (j) => {
      try { return { ...j, data: await smallPicture(j.source, load) } } catch (e) { return { ...j, problem: String(e.message) } }
    })))
  }
  return out
}
