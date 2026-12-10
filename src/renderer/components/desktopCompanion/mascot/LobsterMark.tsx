interface BrandMarkProps {
  size: number;
  className?: string;
}

export default function UworkMark({ size, className }: BrandMarkProps) {
  return <img className={`lobster-mark ${className ?? ''}`} src="./logo.png" alt="" width={size} height={size} draggable={false} />;
}
