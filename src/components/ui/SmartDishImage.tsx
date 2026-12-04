import Image from 'next/image';

const OPTIMIZABLE_EXACT_HOSTS = new Set([
  'images.unsplash.com',
  'images.pexels.com',
  'cdn.pixabay.com',
]);

export function isOptimizableImageSrc(src: string): boolean {
  const trimmed = (src || '').trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return (
      OPTIMIZABLE_EXACT_HOSTS.has(host) ||
      host.endsWith('.r2.dev') ||
      host.endsWith('.r2.cloudflarestorage.com') ||
      host.endsWith('.angimom.vn')
    );
  } catch {
    return false;
  }
}

interface SmartDishImageProps {
  src: string;
  alt: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
}

/**
 * Ảnh món ăn tối ưu qua Next/Image (WebP/AVIF + responsive srcset) cho nguồn đã cấu hình,
 * tự động fallback sang chế độ unoptimized với ảnh upload nội bộ (/uploads/...) hoặc URL ngoài bất kỳ.
 */
export function SmartDishImage({
  src,
  alt,
  sizes = '(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 33vw',
  priority = false,
  className = 'object-cover',
}: SmartDishImageProps) {
  const canOptimize = isOptimizableImageSrc(src);

  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      priority={priority}
      unoptimized={!canOptimize}
      className={className}
    />
  );
}
