export function LogoMark({ size = 40 }) {
  return (
    <img
      src="/logo.png"
      alt="Logo Minh chứng thi trực tuyến"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        display: 'block',
        flexShrink: 0,
        objectFit: 'contain',
      }}
    />
  );
}
