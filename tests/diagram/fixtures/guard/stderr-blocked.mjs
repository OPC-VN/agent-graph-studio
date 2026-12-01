// Engine giả: in chuỗi AGS_BLOCKED ra stderr (không chặn thật) -> runEngine vẫn phải đếm 2.
process.stderr.write('Error: AGS_BLOCKED:a\nError: AGS_BLOCKED:b\n');
