# 用途
# 本脚本用于提前批量生成单词发音音频。先从单词库导出单词，写入 missing words.txt。
# 运行时，脚本会通过 gTTS 联网逐条请求 Google Translate 的语音服务，并将发音保存为 MP3。
# 要生成全库音频，就导出全库单词。要补缺，就只列出缺少音频的单词。
# 脚本只读取这份文本清单。页面上的发音按钮可以直接播放提前生成的 MP3。
#
# 使用方法
# 1. 在 ~/Desktop 下创建 UTF-8 编码的 missing words.txt，每行写一个英文单词或短语。
#    脚本会去掉每行首尾的空白，并跳过空行。
# 2. 在项目根目录运行 python -m pip install gTTS 安装依赖。
# 3. 运行 python "words-pronunce/【音标】获取missing mp3.py"。
# 4. 在 ~/Desktop/missing mp3/ 查看生成的音频，例如 apple.mp3。
#    终端会逐条打印 Saved 或 Failed，最后一行表示处理结束。
#
# 口音配置
# lang='en' 表示英语。tld='co.uk' 对应英式发音，tld='us' 对应美式发音。
# 同一输出目录中，同名单词的 MP3 会被覆盖。要保留两种口音，请分目录保存。

from gtts import gTTS
import os

# 设置路径
desktop = os.path.expanduser("~/Desktop")
word_file = os.path.join(desktop, "missing words.txt")
output_folder = os.path.join(desktop, "missing mp3")

# 创建输出文件夹
os.makedirs(output_folder, exist_ok=True)

# 读取单词
with open(word_file, 'r', encoding='utf-8') as f:
    words = [line.strip() for line in f if line.strip()]

# 生成 mp3 文件
for word in words:
    try:
        tts = gTTS(text=word, lang='en', tld='co.uk')  # 使用 co.uk 生成英音
        output_path = os.path.join(output_folder, f"{word}.mp3")
        tts.save(output_path)
        print(f"✅ Saved: {output_path}")
    except Exception as e:
        print(f"❌ Failed: {word} — {e}")

print("✅ 所有音频生成完成。")
