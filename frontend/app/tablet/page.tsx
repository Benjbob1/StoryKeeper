import Link from "next/link";

const tiles = [
  { href: "/tablet/photos", label: "My Photos", art: "linear-gradient(135deg, #5aa58f, #17776c)" },
  { href: "/tablet/family", label: "My Family", art: "linear-gradient(135deg, #f0a73a, #d9673b)" },
  { href: "/tablet/music", label: "My Music", art: "linear-gradient(135deg, #7fb3d5, #2f6f9f)" },
  { href: "/tablet/training", label: "Memory Training", art: "linear-gradient(135deg, #9b8fd0, #5a4fa0)" },
];

export default function TabletHome() {
  return (
    <>
      <h1 className="sr-only">Home</h1>
      <Link href="/tablet/slideshow" className="tile-banner">Slideshow</Link>
      <nav className="tiles" aria-label="Home">
        {tiles.map((tile) => (
          <Link key={tile.href} href={tile.href} className="tile">
            <span className="tile-art" style={{ background: tile.art }} />
            <span className="tile-label">{tile.label}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
