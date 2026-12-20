import { LoaderCircle } from 'lucide-react'

export default function LoadingScreen({ label = 'جاري تجهيز النظام...' }) {
  return (
    <div className="loading-screen">
      <div className="loading-card">
        <img className="loading-brand-logo" src="/productivity-logo.png" alt="" width="36" height="36" />
        <LoaderCircle className="spin-icon" size={22} />
        <span>{label}</span>
      </div>
    </div>
  )
}
