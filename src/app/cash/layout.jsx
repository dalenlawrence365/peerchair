export const metadata = { title: "Morning cash report", appleWebApp: { title: "Morning cash" } }

const FONTS = "https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600&family=Instrument+Serif&display=swap"

export default function CashLayout({ children }) {
  return <><link rel="stylesheet" href={FONTS} />{children}</>
}
