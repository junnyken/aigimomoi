# ĂN GÌ MOM — Warm Kitchen Design System (`MASTER.md`)

Tài liệu chuẩn thiết kế giao diện chính thức cho dự án **ĂN GÌ MOM** (cập nhật `04/12/2026`, đối chiếu trực tiếp với `src/app/globals.css`, `next.config.ts` và chuẩn `ui-ux-pro-max`).

---

## 1. Bảng màu & Semantic Tokens (`src/app/globals.css`)

- **Phong cách:** **Warm Kitchen** (Kem nhạt + Xanh lá ấm + Cam đất nướng), đạt chuẩn tương phản WCAG 2.2 AA (`>= 4.5:1` chữ thường, `>= 3:1` chữ lớn/viền).
- **Quy tắc:** Ưu tiên dùng biến CSS `var(--color-*)` thay cho hex thô trong component mới.

| Token | Giá trị | Vai trò |
|---|---|---|
| `--color-bg-primary` | `#FAF7F0` | Nền trang chính ấm mắt |
| `--color-surface-white` | `#FFFFFF` | Thẻ công thức, modal, header |
| `--color-surface-raised` | `#F4EFE6` | Ô lọc, khối nổi nhẹ |
| `--color-surface-subtle` | `#EFE9DC` | Skeleton & nền phụ |
| `--color-text-primary` | `#253126` | Tiêu đề & chữ chính |
| `--color-text-secondary` | `#596454` | Mô tả, phụ đề, nhãn |
| `--color-text-muted` | `#768271` | Thông tin phụ |
| `--color-brand-primary` | `#3F6240` | CTA chính, tab đang chọn, focus ring |
| `--color-accent-primary` | `#B75B35` | Điểm nhấn Kcal / Chú ý ẩm thực |
| `--color-danger-base` / `--color-error-base` | `#DC2626` | Trạng thái lỗi, xóa vĩnh viễn, hết giờ |

---

## 2. Typography & Số liệu

- **Font chính (`src/app/layout.tsx` + `src/app/globals.css`):** `Be Vietnam Pro` (`weight: 400, 500, 600, 700`, `subsets: ['latin', 'vietnamese']`, `display: 'swap'`) liên kết đúng biến `--font-be-vietnam-pro`.
- **Cỡ chữ tối thiểu:** Thân bài `>= 14–16px` (`html { font-size: 16px }`), hạn chế text quá nhỏ (`< 12px`) cho thông tin hành động.
- **Số liệu thẳng hàng (`tabular-nums`):** Bắt buộc gắn `tabular-nums` cho mọi chỉ số Kcal, chi phí đi chợ, khẩu phần và đồng hồ đếm ngược nấu ăn.

---

## 3. Accessibility & Tương tác Mobile (WCAG 2.2 AA)

- **Focus Ring & Skip Link:** Toàn cục `:focus-visible` dùng `--focus-ring`, có `.skip-link` (`Chuyển đến nội dung chính` trỏ `#main-content`).
- **Reduced Motion:** Tôn trọng `@media (prefers-reduced-motion: reduce)` trong `globals.css`.
- **Vùng chạm & Phản hồi:** `touch-action: manipulation` trên phần tử tương tác; vùng chạm icon tối thiểu `40–44px` trên mobile (`min-w-10 min-h-10` / `min-h-11`); gắn `cursor-pointer` trên button.
- **Cấm `alert()` & `window.confirm()`:** Mọi xác nhận xóa/hủy phá hủy bắt buộc dùng `<ConfirmDialog>` (`src/components/ui/ConfirmDialog.tsx`) với `role="dialog"`, `aria-modal="true"` và hỗ trợ `Escape`.

---

## 4. Ảnh, Icon & Trạng thái tải

- **Ảnh món ăn (`SmartDishImage` — `src/components/ui/SmartDishImage.tsx`):** Dùng `next/image` (WebP/AVIF + responsive `sizes`) cho Unsplash/R2 và tự fallback `unoptimized` cho `/uploads/...` hoặc domain ngoài. Giữ nguyên nhãn **"Ảnh minh họa"** & **"Đã nấu thử"** theo quyết định **D23**.
- **Icon SVG chuẩn (`lucide-react`):** Dùng icon SVG sắc nét, **không chèn emoji đứng cạnh Lucide SVG icon** trên UI công khai.
- **Skeleton Route (`loading.tsx`):** Duy trì `loading.tsx` Warm Kitchen khớp layout cho `/mon-an`, `/cong-thuc/[slug]`, `/meal`, `/tinh-calo`, `/nhat-ky`.
