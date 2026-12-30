export const metadata = { title: "AI spending", appleWebApp: { title: "AI spending" } }

const FONTS = "https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&family=Instrument+Serif&display=swap"

export default function SpendLayout({ children }) {
  return <><link rel="stylesheet" href={FONTS} />{children}</>
}
