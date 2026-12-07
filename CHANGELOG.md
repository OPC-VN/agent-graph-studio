# Thay đổi

## Unreleased

## 0.3.0 — 2026-12-07

- Skill `diagram-design` thêm mẫu `workflow-swimlane-gates` với 6 làn, có làn người và cổng duyệt. Mục «Quy trình có làn người và cổng» trong `SKILL.md` ghi các giới hạn đã đo (`col` từ 0 đến 5, nhãn nút khoảng 26 ký tự trở xuống, `explanation` tối đa 1 200 ký tự). Lệnh `scripts/diagram.cjs bundle` sinh trang HTML nhiều tab từ manifest, hỗ trợ ghi chú có kiểu, dùng chính sách bảo mật nội dung (CSP) cho phép script theo mã băm và không ghi đè tệp đã có. Hàm `checkHtml` nhận tùy chọn `extraScriptHashes`.

## 0.2.1 — 2026-12-01

- Mô tả skill `diagram-design`: dùng cả khi người dùng không nêu định dạng đầu ra (sơ đồ cho tài liệu, slide, review, chat); chỉ nhường khi người dùng xin mã Mermaid.

## 0.2.0 — 2026-12-01

- Thêm skill `diagram-design`: lệnh `scripts/diagram.cjs` (`route`, `build`, `export`) dựng sơ đồ tự do thành HTML offline, SVG và PNG bằng engine Archify (ghim `d6b0f71f2`), dàn trang ELK cho kiến trúc lớn (hơn 16 thành phần); bảng 12 tình huống, 10 mẫu đặc tả.

## 0.1.0

- Chuẩn bị hai profile trạm nội bộ cho phạm vi nguồn đã ghim; chưa phát hành hoặc cài bền vững.
