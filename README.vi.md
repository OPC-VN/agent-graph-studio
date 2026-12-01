# Agent Graph Studio — gói trạm nội bộ ứng viên

[English](README.md) · [Hướng dẫn](GUIDE.vi.md)

Ba skill. Hai profile cục bộ trả biên nhận cho bản kỹ thuật và luồng nghiệp vụ đã biên tập từ các nguồn OpcOS được chọn; skill thứ ba vẽ sơ đồ tự do. Sau review, chạy `node scripts/technical.cjs` hoặc `node scripts/business.cjs` từ gốc gói. Người có quyền tự mở bản xem hiện có; stdout của skill chỉ chứa biên nhận, không chứa metadata nguồn hay HTML.

## Skill

- `ags-technical`: biên nhận cho bản kỹ thuật đã review.
- `ags-business`: biên nhận cho luồng nghiệp vụ đã biên tập.
- `diagram-design`: sơ đồ tự do (kiến trúc, quy trình, tuần tự, ERD, vòng đời, luồng dữ liệu, cây, lớp, timeline, waterfall) thành trang HTML offline kèm SVG và PNG, dựng cục bộ bằng `node scripts/diagram.cjs route|build|export`. Xem `skills/diagram-design/SKILL.md`.

## Engine và model

`ags-technical` và `ags-business` dùng runtime workspace đã review (một thành phần phân tích Python và một thành phần dựng workflow); thông báo bản quyền bên thứ ba được giữ cùng runtime. Hai skill này không sao chép tài sản upstream, input riêng tư hay output.

`diagram-design` chạy độc lập, không dùng runtime trạm. Mã engine được nhận vào và ghim trong `vendor/`: Archify (dựng sơ đồ, xuất SVG) và bộ dàn trang ELK của Floorplan, đã loại hoặc thay bằng stub các đường mạng và cập nhật. Giấy phép và ghi công ở `vendor/NOTICE.md`; commit ghim và băm tệp ở `vendor/MANIFEST.json`. Chạy offline dưới lớp chặn mạng và tiến trình; xuất PNG cần Edge hoặc Chrome trên máy. Không skill nào gọi model.

Gói sibling này dành cho trạm Windows đã review; cách cài nằm trong hướng dẫn. Hai skill profile phụ thuộc runtime trạm đã ghim. Gói không khai hook, MCP, provider hay tác vụ tự khởi động. Chưa chứng minh bao phủ toàn upstream hay khả năng chạy trên máy khác.
