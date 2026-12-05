---
name: ags-technical
description: "Use when reviewing the approved fixed-scope OpcOS and Orbit technical relationships with Agent Graph Studio. Not for arbitrary repositories or live source search."
---

# Sơ đồ kỹ thuật OpcOS

**Summary (EN):** Run the reviewed fixed-scope technical profile and report its receipt. The user can open the local preview separately.

Khi người dùng yêu cầu bản kỹ thuật cục bộ đã duyệt, chạy `node ../../scripts/technical.cjs` từ thư mục skill này. Tuyến này xử lý đúng 11 blob đã ghim qua runtime trạm; đầu ra cho agent chỉ là biên nhận, không phải toàn bộ repo hay quan sát thực thi. Không nhận đường dẫn nguồn tùy ý.

Người có quyền tự mở mục kỹ thuật của bản xem trong `_dev/uat/opcos/private-preview/` dưới trạm đã phân giải. Trạm mặc định là `_STUDIOS/agent-graph-studio` dưới gốc workspaces. Không nạp nội dung HTML hoặc source vào hội thoại.

Nếu runtime, pin hoặc quyền không đạt, báo lỗi và dừng; không tự đổi cấu hình, gọi provider hoặc mở rộng nguồn. Xem `GUIDE.md` để biết điều kiện trạm và giới hạn.
