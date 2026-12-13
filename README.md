# DX資格トレーナー

基本情報技術者試験に向けた、iPhone向けの学習アプリ(PWA)。忘却曲線にもとづいて復習します。

- **復習カード**:FSRS方式で、カードごとに次の出題日を計算する。試験日より後には飛ばさない
- **4択演習**:今日の学習／10問だけ／模試30問／苦手克服／科目B特訓／実力診断
- **音声**:画面ロック中も聞けるMP3講座(分野別。音声はVOICEVOX:冥鳴ひまり)と、自分の復習カードの読み上げ
- **問題の追加**:Claudeで作ったJSONを貼り付けて追加できる
- **使い方・学習ガイド**:アプリ内の📖ボタンから開ける
- **データの保存**:学習記録は端末内(localStorage)だけに保存。設定画面からバックアップできる

## iPhoneへの入れ方
1. 公開したURLをSafariで開く
2. 共有ボタン →「ホーム画面に追加」
3. 音声画面の「オフライン保存」を押すと、電波のない場所でも聞ける

## 開発
```bash
python3 tools/build_cards.py      # tools/content.py → data/cards.js
VV_DIR=/path/to/vv python3 tools/make_audio.py   # 音声の生成(VOICEVOX。準備はスクリプト冒頭のコメント参照)
python3 tools/make_audio.py --engine openjtalk   # VOICEVOXがない場合の予備(機械的な声)
python3 -m http.server 8765       # http://localhost:8765 で動作確認
```
問題は `tools/content.py` に追記します。問題文を書き換えるとIDが変わり、そのカードの学習履歴は引き継がれません。
アプリを更新したら、`sw.js` の `VERSION` を上げてください(上げないと、端末に古い版のキャッシュが残ります)。

問題はすべてオリジナルです(IPAの過去問は収録していません)。
