# Hướng dẫn trạm

[English](GUIDE.md) · [README](README.vi.md)

Dùng Windows, Node và runtime workspace đã review. Nếu vị trí gói không giúp tìm gốc OpcOS, đặt `OPCOS_ROOT`; nếu có cả hai, chúng phải khớp. Các lối vào kiểm marker và hash runtime trước khi gọi. Runtime bên dưới vẫn ghim máy và công cụ đã review; tìm được gốc không làm nó portable.

Sau khi sibling được đăng ký và checkout đã có, OpcOS cung cấp hai lệnh riêng để đăng ký marketplace cục bộ và cài plugin:

```powershell
& "$env:OPCOS_ROOT\system\operations\tasks\register-marketplace.ps1" -Marketplace agent-graph-studio -Tool claude
& "$env:OPCOS_ROOT\system\operations\tasks\install-plugin.ps1" -Name agent-graph-studio -Marketplace agent-graph-studio -Tool claude -SkipRuntime
```

Host tự ghi cache và cấu hình plugin. Để gỡ plugin, dùng `claude plugin uninstall agent-graph-studio@agent-graph-studio`; chỉ gỡ marketplace riêng khi không còn cần. Đây là hướng dẫn, không phải bằng chứng đã cài.

Tại gốc gói, chạy `node scripts/technical.cjs` để lấy biên nhận kỹ thuật hoặc `node scripts/business.cjs` để lấy biên nhận nghiệp vụ.

Chỉ chạy profile khi có quyền xử lý 11 blob được chọn. Stdout chỉ gồm profile, số lượng và digest. Thiếu runtime hoặc pin khác thì dừng; không tự sửa quyền, cài dependency hay mở rộng nguồn. Người có quyền tự mở bản xem bảo vệ hiện có theo hồ sơ B05 cục bộ; agent không nạp HTML vào cuộc trò chuyện với model.

## Thư mục tạo khi cài

Gói không tự cấp runtime. Host có thể tạo cache và cấu hình khi cài; runtime và dữ liệu đã có nằm ngoài gói trong workspace OpcOS. Kiểm quyền động, refresh, provider và host UAT là công việc riêng.
