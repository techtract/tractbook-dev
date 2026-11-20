// "Continue with Google" button. The Google "G" is Google's own artwork, so it is loaded from
// public/google-g.png (download it from Google's sign-in branding page). If the file is missing the
// button still works, it just shows the words without the icon.

export default function GoogleButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full mb-3 btn-glass btn-glass-primary">
      <img
        src="/google-g.png"
        alt=""
        width={20}
        height={20}
        className="shrink-0"
        onError={(e) => {
          e.currentTarget.style.display = "none"
        }}
      />
      {label}
    </button>
  )
}
