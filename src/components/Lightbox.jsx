import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';

export function Lightbox({ images, index, onClose, onChangeIndex }) {
  const current = images[index];

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && index > 0) onChangeIndex(index - 1);
      if (e.key === 'ArrowRight' && index < images.length - 1) onChangeIndex(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, images.length, onClose, onChangeIndex]);

  if (!current) return null;

  return (
    <div className="lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="lightbox-top" onClick={(e) => e.stopPropagation()}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {current.title || 'Xem ảnh minh chứng'}
          </div>
          {images.length > 1 && (
            <div style={{ fontSize: 12.5, opacity: 0.78 }}>
              Ảnh {index + 1} / {images.length}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <a
            href={current.url}
            download
            className="btn btn-sm"
            style={{ background: 'rgba(255,255,255,0.14)', borderColor: 'rgba(255,255,255,0.28)', color: '#fff' }}
          >
            <Download size={15} /> Tải ảnh
          </a>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            style={{ background: 'rgba(255,255,255,0.14)', borderColor: 'rgba(255,255,255,0.28)', color: '#fff' }}
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="lightbox-stage" onClick={(e) => e.stopPropagation()}>
        {images.length > 1 && index > 0 && (
          <button
            type="button"
            className="lightbox-nav prev"
            onClick={() => onChangeIndex(index - 1)}
            aria-label="Ảnh trước"
          >
            <ChevronLeft size={22} />
          </button>
        )}
        <img src={current.url} alt={current.title || 'Ảnh minh chứng'} />
        {images.length > 1 && index < images.length - 1 && (
          <button
            type="button"
            className="lightbox-nav next"
            onClick={() => onChangeIndex(index + 1)}
            aria-label="Ảnh tiếp theo"
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>
    </div>
  );
}
