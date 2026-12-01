# Agent Graph Studio — gói trạm nội bộ ứng viên

[English](README.md) · [Hướng dẫn](GUIDE.vi.md)

Hai profile cục bộ trả biên nhận cho bản kỹ thuật và luồng nghiệp vụ đã biên tập từ các nguồn OpcOS được chọn. Sau review, chạy `node scripts/technical.cjs` hoặc `node scripts/business.cjs` từ gốc gói. Người có quyền tự mở bản xem hiện có; stdout của skill chỉ chứa biên nhận, không chứa metadata nguồn hay HTML.

## Skill

- `ags-technical`: biên nhận cho bản kỹ thuật đã review.
- `ags-business`: biên nhận cho luồng nghiệp vụ đã biên tập.
- `diagram-design`: sơ đồ tự do (kiến trúc, quy trình, tuần tự, ERD, vòng đời, luồng dữ liệu, cây, lớp, timeline, waterfall) thành trang HTML offline kèm SVG và PNG, dựng cục bộ bằng `node scripts/diagram.cjs route|build|export`. Xem `skills/diagram-design/SKILL.md`.

## Engine và model

Runtime workspace đã review dùng một thành phần phân tích Python và một thành phần dựng workflow; thông báo bản quyền bên thứ ba được giữ cùng runtime. Không gọi model. Gói không sao chép tài sản upstream, input riêng tư hay output.

Gói sibling này dành cho trạm Windows đã review; cách cài nằm trong hướng dẫn. Gói phụ thuộc runtime trạm đã ghim; không khai hook, MCP, provider hay tác vụ tự khởi động. Chưa chứng minh bao phủ toàn upstream hay khả năng chạy trên máy khác.
