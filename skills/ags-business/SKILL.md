---
name: ags-business
description: "Use when reviewing the approved curated OpcOS adoption workflow and its source locators. Not for executing or replacing the workflow."
---

# Luồng nghiệp vụ OpcOS

**Summary (EN):** Run the reviewed fixed-scope business profile and report its receipt. The user can open the local preview separately.

Khi người dùng yêu cầu luồng cục bộ đã duyệt, chạy `node ../../scripts/business.cjs` từ thư mục skill này. Luồng được biên tập từ nguồn đã ghim: người có thẩm quyền quyết định, các nhánh là kết quả thay thế, và đề xuất không tự thực thi. Đầu ra cho agent chỉ là biên nhận; luồng không thay thế SOP hoặc chứng minh workflow đã chạy.

Người có quyền tự mở mục nghiệp vụ của bản xem trong `_dev/uat/opcos/private-preview/` dưới trạm đã phân giải. Trạm mặc định là `_STUDIOS/agent-graph-studio` dưới gốc workspaces. Không nạp nội dung HTML hoặc source vào hội thoại.

Nếu runtime, pin hoặc quyền không đạt, báo lỗi và dừng; không tự đổi cấu hình, gọi provider hoặc mở rộng nguồn. Xem `GUIDE.md` để biết điều kiện trạm và giới hạn.
