"use client"
import ThreeThings from "@/components/ThreeThings"
import OlderTodos from "@/components/OlderTodos"

export default function TodosPage() {
  return (
    <main style={{ padding: "26px 20px 80px", maxWidth: 660, margin: "0 auto" }}>
      <ThreeThings personBase="/people/" />
      <OlderTodos />
    </main>
  )
}
