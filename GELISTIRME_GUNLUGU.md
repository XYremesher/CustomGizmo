# Geliştirme Günlüğü

## 2 Aralık 2026 — Island Cave mobil testi

- Başlangıçta telefonda 28–45 FPS ölçüldü. Mobil çözünürlük sınırından sonra performans yaklaşık 40 FPS civarında kaldı.
- Benchmark'ta voxel maskesi açıkken 43 FPS, kapalıyken 60 FPS görüldü. Fragment başına BVH sorgusu yerine voxel doluluk dokusu kullanıldı; normal görünümde FPS 60'a çıktı.
- Mağara portalları için görünürlük elemesi denendi. Su ve zemini maskeden çıkarmak görsel sorunlara yol açınca maske yeniden etkinleştirildi ve kenarları yumuşatma denendi.
- Son değişikliklerden sonra 7 cave testi geçti; aşağıdaki sonuçlar telefon testinden.
- Oyun başlangıçta 60 FPS çalıştı.
- Su, voxel sınırlarını tam kapatmıyor; özellikle dönemeçlerde açık alanlar görülüyor.
- Birkaç voxel kırmak FPS'i değiştirmedi.
- Daha derine kazınca FPS 20–30'a, mağaranın içine yürüyünce yaklaşık 20'ye düştü.
- Test edilen son düzeltme: `c38d223` (su ve zemin için voxel maskesinin yeniden etkinleştirilmesi ve maske kenarlarının yumuşatılması).

Sonraki çalışma: Su ve voxel sınırlarındaki açıklıkları ve derine kazarken veya mağaraya girerken yaşanan performans düşüşünü incele.

## 1 Aralık 2026 — Voxel, çit ve mağara çalışmaları

- Çit yerleştirmede arazi katmanı, yüzeye oturma, önizleme ve grid yükseklik örneklemesi üzerinde düzeltmeler yapıldı. Telefonu donduran önizleme raycast'leri yalnızca kesin yerleştirmede kullanılacak şekilde ayrıldı.
- Deneysel voxel bulutları ve gece-gündüz önizlemesi eklendi.
- Voxel yakınında kamera titremesi ve kuru görünen mağarada su fiziği düzeltildi. Sabit kamera ve zıplama testleri olumluydu; dış sudaki davranış, hareketli kamera geçişleri ve telefon performansı ayrıca doğrulanmalıydı.
- Island Cave, oyunun voxel mesher'ı ve mevcut suyu kullanılarak seçilebilir bir test seviyesi olarak geliştirildi.
- Mağara overlay/dither görünümü, girişin içeriden okunabilirliği ve giriş açıklığının kesintisiz görünmesi üzerinde çalışıldı.
