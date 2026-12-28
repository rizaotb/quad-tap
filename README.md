# QuadTap 🎮

Tek ekranda **2–4 kişinin** aynı anda oynadığı, tek dokunuşlu kontrollere sahip, **sıfır harici bağımlılıklı** ve **%100 çevrimdışı** çalışan HTML5 Canvas & Android parti oyunu koleksiyonu.

## Mini Oyunlar (8 Adet)
1. **👆 En Hızlı Dokunma (`tapRace`)** — Hızlı bas, kırmızı tuzakta dur (`-3`), son 3 saniye `2× Ateşli Mod`!
2. **🎯 Zamanlama Çubuğu (`timingBar`)** — Hareketli ibreyi yeşil hedefin tam ortasında durdur (3 alt tur).
3. **🤼 Sumo İtişme (`sumoPush`)** — Basılı tutarak güç doldur, bırakıp rakipleri küçülen ringden dışarı it (`💪 Dev Sumo` & `❄️ Kaygan Buz`).
4. **🏃 Koşu Yarışı (`runRace`)** — Otomatik koşuda tek ve çift zıplamayla yüksek engelleri aş, `⚡ Turbo` şeritlerini yakala.
5. **🍣 Sushi Stack (`sushiStack`)** — Nigiri, maki, somon ve tamago parçalarını dengeli diz, altın sushileri (`2×`) ve son 15 saniye rüzgârını yönet.
6. **☄️ Meteor Yağmuru (`meteorDodge`)** — Dokunarak yön değiştir, meteorlardan kaç ve `🛡️ Enerji Kalkanı` topla.
7. **💣 Sıcak Patates (`hotPotato`)** — Depar atarak bombayı rakiplere devret, pinball tamponlarından sek.
8. **🎈 Balon Şişirme (`balloonPump`)** — Basılı tutarak şişir, patlatmadan bırak; `%80+` dolulukta `🔥 +%15 Cesaret Bonusu` kazan!

## Hazır Çıktılar (`dist/`)
- **Android APK**: `dist/quad-tap.apk` (`com.quadtap.party`, Android 7.0+ / API 24+, tam ekran immersive mod, çevrimdışı WebView, donanım geri tuşu desteği).
- **Tek Dosya Web Sürümü**: `dist/quad-tap.html` (tarayıcıda doğrudan çift tıklayarak internetsiz çalışır).

## Geliştirme & Derleme Komutları

```bash
# Birim testlerini çalıştır (Node.js yerleşik test koşucusu, 90 test)
npm test

# Tek dosyalık taşınabilir HTML üret (dist/quad-tap.html)
npm run build:html

# İmzalı Android APK üret (dist/quad-tap.apk — Android SDK + JDK gerekir)
npm run build:apk
```
