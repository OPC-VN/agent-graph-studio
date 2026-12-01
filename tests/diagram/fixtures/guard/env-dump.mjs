// Engine giả: in tên các biến môi trường (bỏ biến ẩn của Windows bắt đầu bằng '=').
process.stdout.write(JSON.stringify(Object.keys(process.env).filter((k) => !k.startsWith('='))));
