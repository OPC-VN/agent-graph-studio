# Hướng dẫn trạm

[English](GUIDE.md) · [README](README.vi.md)

Dùng Windows, Node và bộ chạy trong workspace đã được rà soát. Trong OpcOS, các lệnh dùng `python` để tìm trạm theo `workspace.station.json`. Bộ phân giải được tìm dưới `OPCOS_ROOT`, hoặc dưới thư mục cha của `OPCOS_WORKSPACES` nếu thiếu `OPCOS_ROOT`. Nếu lệnh cũng tìm được gốc OpcOS từ vị trí gói, hai đường gốc phải khớp. Trước khi chạy, lệnh kiểm tệp đánh dấu gốc và mã băm của `_dev/install-local/query-v1/run-batch.cjs` trong trạm đã phân giải. Bộ chạy vẫn gắn với máy và công cụ đã được rà soát.

Sau khi sibling được đăng ký và checkout đã có, OpcOS cung cấp hai lệnh riêng để đăng ký marketplace cục bộ và cài plugin:

```powershell
& "$env:OPCOS_ROOT\system\operations\tasks\register-marketplace.ps1" -Marketplace agent-graph-studio -Tool claude
& "$env:OPCOS_ROOT\system\operations\tasks\install-plugin.ps1" -Name agent-graph-studio -Marketplace agent-graph-studio -Tool claude -SkipRuntime
```

Host tự ghi cache và cấu hình plugin. Để gỡ plugin, dùng `claude plugin uninstall agent-graph-studio@agent-graph-studio`; chỉ gỡ marketplace riêng khi không còn cần. Đây là hướng dẫn, không phải bằng chứng đã cài.

Tại gốc gói, chạy `node scripts/technical.cjs` để lấy biên nhận kỹ thuật hoặc `node scripts/business.cjs` để lấy biên nhận nghiệp vụ.

Chỉ chạy profile khi có quyền xử lý 11 blob được chọn. Stdout chỉ gồm profile, số lượng và digest. Thiếu runtime hoặc pin khác thì dừng; không tự sửa quyền, cài dependency hay mở rộng nguồn. Người có quyền tự mở bản xem bảo vệ hiện có theo hồ sơ B05 cục bộ; agent không nạp HTML vào cuộc trò chuyện với model.

## Skill `diagram-design`

Chạy từ `skills/diagram-design/`: `node ../../scripts/diagram.cjs route "<tình huống>" --json` gợi ý loại sơ đồ và dàn trang; `build --spec <file.json>` ra trang HTML; `export --spec <file.json> --html <file.html> --format both` ra SVG và PNG. Đặc tả bắt đầu từ `skills/diagram-design/examples/<loại>.json`. Lệnh `build` chọn thư mục đầu ra theo thứ tự `--out-dir`, `AGS_DIAGRAM_OUT`, rồi `diagrams/` trong trạm đã phân giải. Trạm mặc định của OpcOS là `_STUDIOS/agent-graph-studio` dưới gốc workspaces. Lệnh `export` ghi cạnh tệp HTML đầu vào. PNG cần Edge hoặc Chrome (không tìm thấy thì đặt `AGS_BROWSER`; nếu không có sẽ thoát mã 4). Chạy offline dưới lớp chặn mạng và tiến trình, không bao giờ ghi đè tệp có sẵn.

Dùng mẫu `examples/workflow-swimlane-gates.json` cho quy trình có nhiều làn vai, trong đó có làn người và cổng duyệt. Lệnh `bundle --manifest <bundle.json> [--out-dir <dir>] [--name index]` gộp các trang HTML đã dựng trong cùng thư mục thành một trang nhiều tab, mặc định là `index.html`, với tab sơ đồ nhúng qua iframe và tab bảng so sánh có thể bật nút lọc. Lệnh không tự chạy `build` hay `export`, trả mã `3` nếu tệp đích đã có và giữ nguyên tệp, hoặc mã `2` nếu manifest hay đường dẫn không hợp lệ (xem mẫu `examples/bundle-example.json`).

## Thư mục tạo khi cài

Gói không tự cấp runtime. Host có thể tạo cache và cấu hình khi cài; runtime và dữ liệu đã có nằm ngoài gói trong workspace OpcOS. Kiểm quyền động, refresh, provider và host UAT là công việc riêng.
