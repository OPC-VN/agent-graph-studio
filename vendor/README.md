# vendor/ — mã bên thứ ba nhận vào theo phạm vi hẹp

Thư mục này chứa mã ngoài (Archify, Floorplan/ELK) dùng cho kỹ năng vẽ sơ đồ chạy offline. Đây không phải mã tự viết; đừng sửa tay.

## Nguồn ghim

| id | repo | commit | giấy phép chính |
|---|---|---|---|
| `archify` | `tt-a1i/archify` | `d6b0f71f25a3337ed2fcd09c973cacf67be7baba` | Apache-2.0 (kèm MIT lịch sử, OFL-1.1 cho phông, MIT/BSD-2 cho trình phân tích HTML) |
| `floorplan` | `haydenschmitty/floorplan` | `94f81b463b7617e06d873ac71323ce71644c8399` | MIT (gói ELK: EPL-2.0) |

## Bố cục

- `vendor/archify/<đường từ gốc repo Archify>` và `vendor/floorplan/<đường từ gốc repo Floorplan>`; ví dụ `vendor/archify/archify/bin/archify.mjs`.
- `MANIFEST.json` — mỗi tệp có `path`, `source`, `upstream_path`, `sha256` (băm hiện tại), `upstream_sha256` (băm bản gốc), `license`, `patched`.
- `patches/<đường-nối-bằng-__>.diff` — diff của từng tệp đã thay bằng stub.
- `NOTICE.md` — ghi công và giấy phép.

## Phạm vi và cách nhận

Chỉ gồm các tệp nằm trong closure dựng–xuất (lệnh `validate`, `render`, `check`, `export-svg` của Archify và bundle ELK), do TK1 truy vết tĩnh và đã quét bằng `inspect_repo` qua skill `opcos-core:adopt-repo`. Không có `SKILL.md`, `references/*`, `modules/code-analysis/`, `pr/`, `bin/preview.mjs`, `bin/delivery-update.mjs` hay các tệp cấm khác của FR7.1.

## Bốn stub (`patched: true`)

Tệp bị import tĩnh từ closure nhưng thuộc vùng cấm (hoặc ngoài phạm vi) được thay bằng tệp cùng đường, cùng tên export, thân không làm gì:

| Tệp | Lý do | Stub |
|---|---|---|
| `archify/bin/update-notice.mjs` | kiểm tra bản cập nhật qua mạng | `REMOVE_UPDATE_NOTICE_SCRIPT = ''` |
| `archify/explainer/check.mjs` | loại `explainer` ngoài phạm vi; kéo `spawnSync`, `execFile` | `isExplainerHtml = () => false` |
| `archify/explainer/browser-check.mjs` | như trên | các export trả rỗng |
| `archify/renderers/shared/generated-brand-marks.mjs` | logo hãng ngoài phạm vi (nhãn hiệu bên thứ ba) | `BRAND_MARKS = []` |

Hệ quả: `brand` dạng tên preset hãng (ví dụ `aws`) bị engine báo không phải brand dựng sẵn.

## Kiểm

`node --test tests/diagram/vendor.test.cjs` — băm khớp manifest, mọi tệp có trong manifest, không đường cấm, stub có diff.

`.gitattributes` đặt `vendor/** -text` để git không đổi dấu xuống dòng (đổi sẽ làm lệch sha256).

## Cập nhật

Không cập nhật tại chỗ. Nâng commit upstream là một sprint riêng: truy vết closure lại, quét `inspect_repo`, dựng lại manifest và stub.
