# Geliştirme Günlüğü

## 12 Aralık 2026 (46) — Sönen ateşin közleri, dördüncü değer seti

Kaan: "bundan sonra test ediyorum. ateşler sönünce odunlar emitte kaldı. torchun ucu da. bunlar sönünce tekrar yakılabilsin odun eklersek."

Neden: `extinguishFire` sadece alev quad'larını gizliyordu; kömür kütükleri (`_campfireCharMat`) ve meşale başı (`_torchHeadMat`) emissive materyaller, alev gidince de parlıyorlardı.

Yapılan: `setEmbersLit(mesh, lit)`. Sönünce bu iki materyal, emissive'i sıfır ve rengi %70 olan önbellekli klonlarıyla değişiyor (`emberOutMat`, klon `userData.emberLitMat` ile orijinali tutuyor); yanınca geri alınıyor. Yeniden yakma zaten vardı: sönmüş ateşin yakıtı 0 < max olduğu için ADD WOOD butonu yakında çıkıyor, odun eklenince `relightFire` çağrılıyor. `window._dbgFires` debug handle'ı eklendi. Headless: meşale emissive mesh 1 → 0 → 1, kamp ateşi 2 → 0 → 2 (söndür/yak).

Değerler: autoFraction 0.40, nearMax 5.70, trunk size 0.40.

## 12 Aralık 2026 (45) — Büyük kamışlar, tırmanırken bitki kesimi yok, üçüncü değer seti

Kaan: "reedler biraz büyük olsun. 1.5 kat falan. mesela ağaca tırmanırken imajdaki gibi oluyor. eski ağaçlarda buna göre bişey vardı." (sonbahar ağacına tırmanırken tacın içinde ellerin yanında delik)

- Kamış: `REED_SCALE_MIN/RANGE` 0.135/0.045 → 0.2025/0.0675 (×1.5). Sabit forest linear ve voxel kamışlarında ortak, ikisi de büyüdü. Headless voxel ölçek 0.23-0.27.
- Tırmanma: eski sistemde `ditherHeld = (isLedgeGrabbing || isClimbingUp)` iken bütün ağaç dither'ı 0'a çekiliyordu. Yeni kesimde karşılığı: `update()`'e gelen `heldObject` (ledgeWallObject) kaya değilse (`holdingOther`) bitki ışın demeti hiç çalışmıyor, plant oklüzyonu söner; canopy/çimen kesimi sadece kaya oklüzyonuyla açılır. Kaya tutarken eskisi gibi. Headless'ta tırmanma senaryosu denenmedi.
- Varsayılanlar (panel ekran görüntülerinden): radius 0.27, plantProbe 0.60, autoFraction 0.80, nearMin 1.35, nearMax 5.0 (slider tavanı 8'e çıktı, Kaan 5'te dayamıştı), centerOffset 0.75. Rock 0.85 / 0.60 / 1.00 / 0.85 / 0; canopies 0.65 / 0.75 / 1.30 / 0.85 / 0; grass 0.85 / 0.75 / 1.30 / 0.75 / 0; trunks değişmedi.

## 12 Aralık 2026 (44) — Delik merkez ofseti, yakın engel min/max

Kaan: "dihter deliğini biraz yukarı doğru offsetini değiştirebilir miyim? camera dihterde ray atıyoruz ya, ray kameraya yakınsa daha geniş açılsın. bunun minimumunu maximumunu ayarlayalım"

Yapılan:
- `settings.centerOffset` (dünya birimi, göğsün üstüne): sadece ekran merkezini (`uCavePlayerScreen`) kaydırıyor. Işınlar ve derinlik hâlâ göğüsten. Panel: "Cut center height offset", −1..2.
- `nearBoost` yerine `nearMin` / `nearMax`: otomatik boyut `lerp(nearMin, nearMax, near)` ile çarpılıyor; near = 1 − ilkVuruş / oyuncuMesafesi. Varsayılan 1 / 2, önceki davranışla aynı. Panel: "Cut scale, first hit at the player (min)" ve "... at the camera (max)".

Doğrulama: sliderlar ayarları değiştiriyor; ofset 1.0 ile meşe arkasında delik yukarı kaymış, karakter deliğin alt kısmında.

## 12 Aralık 2026 (43) — Çimen deliği küçük kalıyordu

Kaan: "pardon bu globalde olacaktı zaten eğer ayrı yaparsak bu sefer grass deliği küçük kalıyor."

Otomatik boyut ve near boost zaten global (`uCaveConeBase`, bütün katmanlar paylaşıyor; katman sadece size çarpanı ekliyor). Çimen deliğinin küçük kalmasının sebebi `playerCut`'taki yükseklik kapısı: `smoothstep(player.y − 0.25, player.y + 0.15, y)`, player.y göğüs (ayak + 0.55), yani kesim ayak + 0.3'ten başlıyor. Bir çimen öbeğinin çoğu bunun altında, delik ağaçtakine göre küçük bir yama gibi okunuyordu. `grass` türü için kapı ayak hizası: `smoothstep(player.y − 0.75, player.y − 0.5, y)`. Diğer türler aynı (önündeki zemin kalsın diye).

Doğrulama: büyük meşenin 3 birim arkasında ekran görüntüsü, delik içindeki çimen kesik, shader hatası yok.

## 12 Aralık 2026 (42) — İlk vuruş kameraya yakınsa geniş

Kaan: "ilk hit kameraya daha yakınsa geniş açılsın."

Yapılan: `update()` her karede ilk engelin kameraya uzaklığını tutuyor (`firstHit`): kaya oklüzyonunda göğüs ışınının ilk terrain vuruşu, bitkide ışın demetindeki ilk mesh/kutu vuruşu. Otomatik boyut `× (1 + nearBoost × clamp(1 − firstHit / oyuncuMesafesi, 0, 1))` ile çarpılıyor; `nearBoost` 1.0 (panel: "Near occluder boost"). Engel karakterin dibindeyse ×1, kameranın dibindeyse ×2. coneMax tavan.

Ölçüm (en büyük meşe, oyuncu ağacın 1.5 / 3 / 5 birim arkasında): near 0.22 / 0.59 / 0.74, R 0.24 / 3.10 / 3.38. 1.5'te ilk halka açık (taç kenarı), diğerlerinde hiçbir halka açık değil. Konsol hatası yok.

## 12 Aralık 2026 (41) — Çimen katmanı ayrıldı, kaya da tamamen otomatik

Kaan: "bence grass ve canophyi ayırmalısın. bu dihter radiusu böyle interaktif olamaz mı? genelde."

Yapılan: yeni kesim türü `grass`. `decorateDecor(object, occluder)` occluder olmayanları (grassMeshes, flowerMeshes) `grass`, occluder olanları (`_voxelDecor`: ağaç tepeleri, kamış, mantar) `decor` yapıyor. `CUT_KINDS` 5 eleman, uniform dizileri [5]. Panelde "Tree canopies & reeds" ve "Grass & flowers". Grass varsayılanı decor ile aynı. Headless: 70 decor, 6 grass, 7 trunk materyali; grass slider'ı yalnız grass'ı değiştiriyor, shader hatası yok.

"Genelde interaktif": halka ışınları zaten kaya oklüzyonunda da çalışıyordu (kaya ışınları `occluded` iken test ediliyor). Ama ekran yarıçapının tabanı hâlâ `room` (exitGap'e göre settings.radius'a büyüme) ile sabit büyüyordu. `settings.auto` açıkken taban artık sadece silüet; büyümeyi sadece halkalar yapıyor. Kamera kayanın içindeyken (`insideScale`) değişmedi. Diğer seviyelerdeki eski Camera Dither sistemi (piksel delik) bu yönteme geçmedi.

## 12 Aralık 2026 (40) — Halka: herhangi bir ışın açıksa halka açık; x-ray kapalı

Kaan: "direkt büyük açılıyor arkasına girmeden. o xray ghostu da kapat."

Neden: #39'da bir halka ancak 5 ışının HEPSİ açıksa açık sayılıyordu. Ağaç karakterin bir yanındayken o yandaki ışın hiçbir halkada açılmadığı için sonuç "hiçbiri açık değil" oluyor, delik en büyük boyutta açılıyordu. Artık halkalar içten dışa taranıyor ve bir halkada HERHANGİ bir ışın açıksa orada duruluyor: ağacın kenarına en yakın çıkış.

Ölçüm (oyuncu ağacın 2 birim arkasında, yana kaydırılarak): çam 1.50 → 1.00 → 0.20 → 0.05 (yan 0/1/2/3), büyük sonbahar ağacı 1.95 → 1.95 → 1.50 → 0.40. Kenarda küçük, tam arkada büyük.

X-ray hayaleti: `window.playerXrayEnabled` varsayılanı false, panel kutusu işaretsiz.

## 12 Aralık 2026 (39) — Otomatik delik boyutu (halka ışınları)

Kaan: "evet" (önerilen halka ışını yöntemine).

Yapılan: karakter ve kamera arasında bir şey varken (kaya ya da bitki oklüzyonu), 3 karede bir karakterin etrafına ekran düzleminde halkalar halinde ışın atılıyor: yarıçaplar 0.4 / 0.8 / 1.3 / 2.0 / 3.0, her halkada 5 yön (sağ, sağ-üst, üst, sol-üst, sol). Alt yarı kullanılmıyor, karakterin altındaki zemine nişan alıp hep "kapalı" okunuyor. Işın hedefe `max(0.3, baseMargin)` kala duruyor. İlk tamamen açık halka bulunuyor; hiçbiri açık değilse son halka × 1.3. `uCaveConeBase` = max(coneBase, halka × autoFraction), hızlı açılıp yarı hızda kapanıyor. coneMax tavan olarak kalıyor.

Tasarım düzeltmesi (ilk denemede): delik "açık halka + pad" olunca ağacı tam kenarına kadar siliyordu. Küçük ağacın kaybolma şikâyetinin aynısı. Artık delik açık yarıçapın bir oranı (`autoFraction` 0.5, panelde slider).

Bulunan hata: #34'teki kamış kutu testi, raycast'i kapalı EN AZ BİR mesh'i olan her occluder'ı kutuya çeviriyordu. Ağaçların bazı parçaları da raycast'siz, bu yüzden bütün ağaçlar bounding box ile test ediliyordu: plant oklüzyonu ağacın çok dışında bile 1'di ve her halka kapalı çıkıyordu. Artık sadece HİÇ raycast edilebilir mesh'i olmayan objeler kutu.

Ölçüm (headless, oyuncu ağacın 2 birim arkasında): küçük sonbahar ağacı (ölçek 0.84) 3.0 halkasında açılıyor, R 1.50; büyük meşe (1.54) hiçbirinde, R 1.95. update() p50 0.10 ms, p95 0.3-0.4 ms. Ekranda: Kaan'ın çimen/yaprak size 2.0 değeriyle küçük ağaç yine tamamen siliniyordu (otomatik boyutun üstüne ×2); 1.0'da küçük ağacın kenarı yerinde, büyük ağaçta orantılı delik. Çimen/yaprak ve plant size varsayılanı 1.0. Kaya size 2.0 bırakıldı.

## 12 Aralık 2026 (38) — Kaan'ın ikinci değer seti

Panel ekran görüntüleriyle gelen değerler varsayılan yapıldı: radius 0.13, coneBase 0.05, coneSlope 0, coneMax 0.50, baseMargin 0.30, plantProbe 0.40, backface 0.60. Rock: 2.0 / 0.60 / 1.00 / 0.65 / 0. Grass & canopies: 2.0 / 0.75 / 1.30 / 0.75 / 0. Tree trunks: 0.95 / 1.05 / 2.50 / 0.40 / 1.5. Plant occluders gelmedi, değişmedi.

Aynı mesajda soru: küçük ağaçta küçük, büyük ağaçta büyük delik nasıl hesaplanmalı; ağaca göre değil de aradaki görüş engeline göre mi açılmalı. Cevap sohbette (öneri: karakterin etrafına halka halinde ışın atıp görüşün açıldığı en küçük yarıçapı bulmak), onay bekliyor.

## 12 Aralık 2026 (37) — Karakterin x-ray hayaleti için aç/kapa

Kaan: "objelerin arkasına girince shaderine bişey oluyor ya karakterin onu on off yapan bi bool koy."

O efekt `Character.setXrayVisible`: karakterin mesh'lerinin `MeshBasicMaterial` kopyaları (xrayMeshes), kameradan karaktere giden ışın bir collidable'a çarpınca görünür oluyor. `window.playerXrayEnabled` (varsayılan true) eklendi, `setXrayVisible` çağrısı onunla kapılı. Panel: Camera Dither → "Player x-ray ghost". `_shelledMesh` (önündeki objeyi kabuğa çeviren efekt) buna bağlı değil, o ayrı. Headless: kutu kapatılınca `playerXrayEnabled` false oluyor.

## 12 Aralık 2026 (36) — Kesim dairesi karaktere ortalı, Kaan'ın değerleri

Kaan ekran görüntüsü ve panel değerleriyle: "galiba konik olması biraz sıkıntı yaratıyordu. sana bazı değerler getirdim. karaktere ortalanmıyor dihter çemberi." Çukurda delik karakterin altına kaymış.

Neden: `caveConeRadius(dist)` dünya yarıçapını FRAGMENT'in uzaklığında projekte ediyordu (`worldR / (dist * screenScale)`). Eğim 0 olsa bile kameraya yakın olan ön kenar daha büyük ekran yarıçapı, karakterin arkasındaki zemin daha küçük yarıçap alıyor; delik aşağı (ön kenara) doğru şişip ortadan kayıyor. Artık projeksiyon `uCavePlayerDistance` ile: eğim 0'da karakter merkezli düz ekran dairesi, eğim > 0 yine kameraya doğru genişletiyor.

Varsayılanlar Kaan'ın değerleri: radius 0.12, coneBase 0.15, coneSlope 0, coneMax 0.20, baseMargin 0, plantProbe 0.40. Grass & canopies: size 2.0, core 0.30, edge 1.30, strength 0.80, baseFill 4.0. Tree trunks: 0.95 / 1.15 / 2.50 / 0.50 / 1.6. Rock ve plant occluders değişmedi. Alt sınırlar: radius 0.02, coneBase 0.05, coneMax 0.05 (Kaan ikisini minimumda kullanıyordu).

Doğrulama: headless'ta oyuncunun altına çukur kazıldı, kaya oklüzyonu 1, delik karakterin üstünde ortalı. Kaan'ın sahnesinin birebir aynısı değil (karakter adanın altına düştü), telefonda bakılmalı.

## 12 Aralık 2026 (35) — Prosedürel gövdeler trunk katmanına

Kaan: "tree trunks ı ayrı layer yapmayalım mı?"

"Tree trunks" katmanı vardı ama `decorateDecor` yalnızca adı `TreeBody` ile başlayan mesh'leri (GLB ağaç) trunk sayıyordu. Voxel seviyedeki ağaçların hepsi prosedürel ve gövdeleri `ProcTreeTrunk`, bunlar `decor` olarak kanopi kesimini alıyordu. Artık ikisi de `trunk`. Headless: 7 `ProcTreeTrunk`'ın 7'si `islandCave:trunk` cache key'inde.

## 12 Aralık 2026 (34) — Söğüt dalları ve yaprak kartları kesilmiyordu

Kaan ekran görüntüsüyle: "bak ağaç yaprakları dihter olmamış" (söğüt: kubbenin üstü dither, sarkan dallar ve yapraklar tam).

Neden: söğüdün 100 yaprak kartı ve 80 sarkan dalı InstancedMesh. #29'da eklenen taban dolgusu `vCaveBaseY`'yi instance'ın orijininden alıyordu; tepede duran her yaprak/dal kendi tabanında sayıldı ve `smoothstep(base, base + baseFill, y)` hep ~0 verdi, yani kesim hiç uygulanmadı. Ölçüm: mesh orijini y 7.26 (ağacın dibi), instance geometrisi -0.5..0.5 ve -0.12..2.28.

Yapılan: `vCaveBaseY = modelMatrix[3].y`, instance matrisi kullanılmıyor. Ağaç parçalarının hepsi ağaç grubunun orijininde, taban artık ağacın dibi. Headless'ta karakter söğüdün altındayken dallar ve kubbe dither oluyor, karakter net.

Ek: kamış öbekleri (`isVoxelReed`) mesh raycast'ini kapatıyor, plant ışın demeti içlerinden geçiyordu. `decorateDecor` raycast'i kapalı mesh içeren occluder'ları `plantBoxOnly`'ye koyuyor; bunlar yatayda %70'e çekilmiş bounding box'larına karşı `ray.intersectBox` ile test ediliyor.

## 12 Aralık 2026 (33) — Yaprak kesiminin şiddeti

Kaan yine: "mesela şuan ağaç yaprakları dihter olmuyor."

Ölçüm: `_plantObjects` üzerinden ağaç türlerinin (sakura, autumn, oak, pine, GLB ağaçlar) tüm mesh'leri `islandCave` cache key'i taşıyor, yani hepsi kesime bağlı. Karakteri bir meşenin arkasına koyunca plant oklüzyonu 1, delik açılıyor. Ama strength 0.6'da birkaç yaprak katmanı üst üste binince her katman piksellerin %40'ını bırakıyor ve karakter neredeyse hiç görünmüyor, "dither olmuyor" gibi okunuyor. 0.6 ile 0.85 yan yana karşılaştırıldı; 0.85'te karakter net. Plant ve decor varsayılanı 0.85.

## 12 Aralık 2026 (32) — Katman başına kesim ayarları, yaprak kesimi geri büyüdü

Kaan: "herşeye ayrı değer veriyorsak panelde bi liste olsun parametrelerini görelim seçince. elle deneyeyim bakalım" ve "mesela şuan ağaç yaprakları dihter olmuyor."

Yapılan: `playerCut` içindeki türe göre sabit sayılar (soft 0.35/0.95, 0.3/0.6, 0.85/1.35; şiddet 0.85, min(0.45, decorStrength), decorStrength; treeCutSize; baseFill) `settings.cut.{terrain,plant,decor,trunk}` altına taşındı: `size, softIn, softOut, strength, baseFill`. Shader'a `uCaveCutShape[4]` (vec4) ve `uCaveCutFill[4]` olarak gidiyor, `update()` her karede eşitliyor. `baseFill` artık her türde var (kaya ve plant için 0 = kapalı). Panelde "Cut layer" seçimi + 5 slider: seçince o katmanın değerleri slider'lara yükleniyor, slider sadece seçili katmanı değiştiriyor. `window.caveTreeDither`, "Tree Dither", "Tree cut size", "Tree base fill height" kaldırıldı.

Yaprak sorunu: headless'ta karakteri ağaç arkasına koyup ölçtüm. Plant oklüzyonu 1'e çıkıyor (ışın demeti çalışıyor), ama kesim yarıçapı kaya yokken ekranın ~0.11'i ve size 0.6 ile yaprakta delik neredeyse görünmüyordu. 0.6 / 0.8 / 1.0 karşılaştırıldı, varsayılan 0.8. `cutState()` artık plant oklüzyonu, ağaç/aday sayısı ve boş bounds sayısını da veriyor; `_plantObjects` debug için açıldı.

Bilinen: seviye yeniden kurulunca seçili olmayan katmanlara elle verilen değerler varsayılana dönüyor (seçili olan slider'dan geri yazılıyor).

## 12 Aralık 2026 (31) — Ağaç kesim boyutu küçültüldü

Kaan: "ağaçların dihter radiusu çok büyük bence."

Neden: `playerCut` içinde bitki ve dekor (kanopi, çimen) için yumuşak kenar `0.85r–1.35r`, kaya için `0.35r–0.95r` aralığındaydı. Aynı koni yarıçapında ağaç deliği kayanınkinden yaklaşık 1.4 kat büyük çıkıyordu.

Yapılan: plant ve decor türlerinde `r` artık `uCaveTreeCutSize` ile çarpılıyor (`settings.treeCutSize`, varsayılan 0.6). Trunk kendi küçük kesimini koruyor. Panele "Tree cut size" slider'ı eklendi (0.2–1.5); 1 eski boyut.

Doğrulama: headless açılışta konsolda shader hatası yok, slider panelde var.

## 12 Aralık 2026 (30) — Ağaç kesimi erken açılıyor, kesim ayarları panelde

- Kaan: "ağaç tepelerinde biraz geç açılıyor gibi dither". Bitki ışını tek bir ışındı (kameradan göğse). Tepe ancak karakterin ortasını kapatınca tutuyordu.
- Eski Camera Dither sistemi (cave'den önceki; eski bloklar ve `treeProbeIntersects`) 5 ışınlık bir demet atıyordu: merkez ve `ditherProbeRadius` (0.2) kadar sağ/sol/üst/alt. Ayrıca 0.15 sn tutma süresi ve piksel cinsinden delik yarıçapı vardı.
- Yeni bitki testi de demet: merkez, `settings.plantProbe` (0.6 dünya birimi) kadar sağ/sol/üst/alt, bir de kafa. İlk isabet yeterli.
- Broad phase: her ağacın dünya bounding sphere'i bir kez ölçülüyor (WeakMap). Işınlar yalnızca kamera-oyuncu doğru parçasına yakın ağaçlara atılıyor. `update()` ortalaması 0.39 ms'den 0.07-0.1 ms'ye indi (tek ışınlı eski hal 0.08 ms).
- Panel (Camera Dither → Island Cave prototype bölümü): Cut size at player (`coneBase`), Cut growth toward camera (`coneSlope`), Cut max size (`coneMax`, ekran yüksekliği oranı), Cut depth margin (`baseMargin`, eskiden sabit 0.05), Tree probe radius, Tree base fill height. `syncIslandCaveSettings` artık voxel seviyesinin entegrasyonundan sonra da çağrılıyor; önceden panel değerleri sadece Island Cave'de uygulanıyordu.
- FPS A/B bu sefer anlamsız çıktı: GPU 83°C ve dışarıdan %40 yüklüydü, efekt kapalıyken bile 89-143 FPS arasında oynadı.

## 12 Aralık 2026 (29) — Kafa görünürken kesim yok, dolu ağaç tabanları

- Kaan, kazılmış bir çukura tepeden bakılan ekran görüntüsüyle: "bu durumda açılmasa da olur çünkü kafasını görüyoruz". Kesim, kameradan oyuncunun göğsüne (+0.55) atılan tek ışınla karar veriyordu; çukurun kenarı göğsü saklayınca bütün kaya deliniyordu.
- Artık terrain ışını göğse çarptığında (ve terrain tutulmuyorken) bir ışın daha kafaya (`settings.headHeight` 1.3; ölçülen Head kemiği 1.26) atılıyor. O açıksa `occluded = false`. Bitki ışını yine göğüs ışınını kullanıyor, raycaster geri kuruluyor. Geçiş mevcut `fade` ile yumuşak. `settings.headCheck` ile kapatılabilir.
- Ağaç tabanları: decor/trunk kesimi objenin (ya da instance'ın) orijininden, yani tabanından itibaren `uCaveBaseFill` (1.2) boyunca smoothstep ile başlıyor. Taban varyingi `vCaveBaseY` vertex enjeksiyonunda; deniz shader'ı da aynı bildirimleri aldığı için ona da yazılıyor.
- Kontrol: iki seviyede de shader hatası yok. Çukur senaryosu headless'ta kurulmadı; telefonda bakılacak.

## 12 Aralık 2026 (28) — Kesimde görünen taban

- Kaan: "oyunun tabanında bi sarı obje var, zemin. bunu kesmiyor muyuz voksel içinde? kabak gibi çıkıyor".
- Terrain gizlenip bakılınca iki şey çıktı:
  - deniz tabanı (`voxelSeabed`, c9b27c, 210×210, en alt katmanın alt yüzünün 2 cm altında);
  - `levelGround.glb`'nin plakası (`Box_1_copy*`, 8fa06a, y 0.6-2.5), platformun altına gömülü.
- `islandInsideVoxel()` yalnızca bir vokselin içini tutuyor (yüz/bevel paylarıyla). İkisi de katmanın altında ya da yüzeyine çok yakın olduğu için hiç maskelenmiyordu.
- Yeni `islandUnderVoxel()`: içinde VEYA tam üstündeki hücre dolu ise discard. Maskeye `floorMaterials` olarak deniz tabanı (her iki seviye) ve zemin modelinin materyalleri (voxel seviyesi) veriliyor; program anahtarı ayrı (`|islandVoxelFloor`).
- Doğrulama: terrain gizlenince ada altı boş, kıyı dışındaki taban ve plaka duruyor. Normal görünümde delik yok.

## 12 Aralık 2026 (27) — Çift spawn, pixel outline, kısmi ağaç dither'ı

- **Çift spawn**: Kaan: "oyun açıldığında iki tur spawn yapıyor, görünüp kayboluyorlar; eski konumlarına yaklaşınca outline çıkıyor". Açılış loglarına stack eklenince üç çağrı görüldü:
  - `buildLevel`;
  - ağaç modelinin retry'ı (in-progress diye atlanıyor);
  - `levelGround.glb` gelince `loadVoxelGround`'un kendi callback'i. Bu sonuncusu ~1 sn sonra seviyeyi baştan kuruyordu: ağaç, pickup, çimen hepsi yeni rastgele yerlere dağılıyordu.
- Zemin modeli artık `buildVoxelLevel` içinde, dağıtmadan önce bekleniyor (`loadVoxelGround(onDone)`). Bekleme in-progress bayrağı altında olduğu için ağaç retry'ı araya giremiyor.
- `_resourcePickups` bu seviyede hiç sıfırlanmıyordu: levelGroup silinse de eski tur listede kalıyor, TAKE butonu ve outline onları eski yerlerinde buluyordu. Artık dağıtmadan önce sıfırlanıyor ve sahnede olmayan (`parent` yok) bir pickup hedef seçilmiyor. Ölçüm: 31 pickup, kopmuş 0.
- **Outline**: inverted hull (iki klon: depth maskesi + normal yönünde şişirilmiş BackSide kabuk, bitmiş karenin üstüne ikinci sahne render'ı) kaldırıldı. Yerine:
  - hedefin tek beyaz klonu, pixel pass'in kendi çözünürlüğünde küçük bir maskeye çiziliyor;
  - tek bir tam ekran üçgen, hedefin ekran kutusuna scissor'lanıp maske texel'i boş ama dört komşusundan biri dolu olan yerleri beyaza boyuyor.
  - Çizgi her obje boyutunda tam bir oyun pikseli ve siyah derinlik kenarlarıyla aynı gridde. Composer'dan sonra çizildiği için o kenarlar üstüne boyayamıyor. Pixel efekti kapalıyken maske ekranın yarı çözünürlüğünde. Taşta ekran görüntüsüyle doğrulandı.
- **Ağaç dither'ı**: decor/trunk kesiminin merkez gücü 1.0'dı; küçük bir ağaç kesimin içine tamamen sığınca bütünüyle yok oluyordu. Artık `uCaveDecorStrength`, varsayılan 0.6: merkezde piksellerin ~%40'ı kalıyor. Gövde `min(0.45, …)`. Panelde "Tree Dither" (`window.caveTreeDither`). Island Cave'in bitki kesimi de aynı değeri kullanıyor.

## 12 Aralık 2026 (26) — Kamera dither'ı tüm voxel seviyelerinde, takılma

- Başka bir oturum, Island Cave'in `createCaveEffects`'ini (oyuncu kesimi, voksel maskesi, portallar) `buildVoxelLevel`'a bağlamıştı. Kaan'ın geri bildirimi: bundan sonra yürürken aşırı takılıyor, karakter sarsılarak yürüyor.
- **Ölçüm (masaüstü RTX 2060, headless, gerçek GPU)**:
  - `update()` kare başına ortalama 0,08 ms, en fazla 0,6 ms; `updateVoxelMask` ortalama 0,07 ms.
  - Efekt açık/kapalı A/B (yeni `window.voxelCaveDitherOff`), 1x ve 4x CPU yavaşlatma: ikisinde de 143-144 FPS, fark yok.
  - Terrain'in DoubleSide olmasının raycast'leri (zemin/duvar) bozup karakteri takıldırdığı şüphesi: yürüyüş hızı dağılımı FrontSide ile aynı, değil.
  - Yani masaüstünde yeniden üretilemedi. Kalan aday telefon GPU'su.
- **Voksel maskesi**: `update(scene)` sahnedeki HER mesh'in materyaline (ağaç, çimen, mantar, pickup, partikül...) `islandInsideVoxel()` ekliyordu: bir `discard` ve parça başına 4'e kadar 3D texture okuması. Mobil GPU'larda shader'da `discard` olması erken derinlik reddini kapatır; her materyalde olunca overdraw'ın tamamı ödenir. Normal voxel seviyesinde kayanın içinde kalan tek şey adaların altından geçen deniz düzlemi. Artık `createCaveEffects(..., { maskWaterOnly: true })` maskeyi sadece su ve deniz tabanına uyguluyor ve her karedeki sahne taramasını da atlıyor (maskelenen materyal: 2; ağaç/çimen kesimi 37 materyalde aynen duruyor). Island Cave eskisi gibi tüm sahneyi maskeliyor.
- **Gölge**: kesim için terrain DoubleSide yapılıyor; gölge geçişi de onu izleyip terrain'i iki yüzüyle çiziyordu. `shadowSide = BackSide`, FrontSide bir materyalin zaten kullandığı değer; gölge kesimden öncekiyle aynı, maliyeti yarı.
- Telefonda hâlâ takılıyorsa sıradaki şüpheli ağaç/çimen kesim shader'larındaki `discard` (dither'ın kendisi) ve `plantObjects`'e karşı her karedeki raycast.

## 4 Aralık 2026 (25) — Kazı takılması, suyun deseni

- Kaan'ın geri bildirimi: dig yaparken FPS 57'ye iniyor (telefonda, yani 60 Hz'de kare kaçırma); suyun desenini sevmiyor.
- **Ölçüm (masaüstü, headless, GL çağrıları sarmalanarak)**: vuruşlar ucuz (13-16 ms). Pahalı olan iki an var:
  - İlk vuruşta bir shader link'i, çatlak malzemesinin ilk çizimi.
  - Bloğun kırıldığı kare. `performDig` 76 ms tutuyordu: `remeshAround` 73, bunun içinde `walkVoxelList` 40 ve `syncGeometry` 18,5 ms. Bir sonraki karede de terrain BVH'sinin yeniden kurulması 18-23 ms ekliyordu.
- **Bounds**: `computeBoundingBox/Sphere` attribute'un tüm KAPASİTESİNİ geziyor; Forest linear voxel'de 98k vertex var, çizilen 24k. `computeDrawnBounds()` yalnızca çizilen aralığı geziyor; aralık dışındaki eski üçgen artıkları da artık kutuya girmiyor.
- **Gömülü köşeler**: köşe taramasında etrafındaki 8 hücrenin hepsi doluysa her üyenin `getFaceVertex`'i null döner, hiçbir şey çizilmez. Bunlar artık bağlantı aramasına girmeden atlanıyor. Bir kazının 5x5x5 bölgesindeki köşelerin çoğu böyle. Üçgen sayısı aynı (7964). Pozisyon toplamı yüklemeler arasında zaten değişiyor (rastgele köşe yarıçapları), o yüzden karşılaştırma mantıksal.
- **BVH**: `ensureBoundsTrees` terrain'e yalnızca Island Cave'de indirect ağaç kuruyordu. Diğer voxel seviyelerinde ilk kazıdan sonra düz ağaç kuruluyordu ve düz ağaç index buffer'ı yeniden sıralıyor; artımlı kazı tam da bu sıraya dayanıyor (Island Cave'in kendi yorumu). Artık her voxel seviyesinin terrain'i için indirect.
- **Çatlak shader'ı**: her voxel seviyesinin başında iki kare kameranın arkasında çiziliyor (`warmCrack`, B'nin `tickBuildWarmup`'ıyla aynı yol). İlk vuruştaki program link'i gitti.
- Sonuç (aynı ölçüm, eski kod stash'lenip): kırılma kareleri eski kodda 87/43/75/47/40 ms, arkasından 25-28 ms'lik bir kare ve 13-19 ms'lik seriler geliyordu. Yeni kodda 72/48/39/35/36 ms, arkasından bir adet ~15 ms'lik kare, seri yok. `performDig` 76 → 26 ms. Kırılma karesi hâlâ en pahalı kare. Kalan maliyetin büyük kısmı `walkVoxelList`'in nesne yoğun yapısı (her köşe/kenar için Vector3 ve string anahtarlar); bir sonraki adım bunu ya da kırılmayı bir worker'a taşımak.
- **Su deseni**: deniz 900 birimlik bir disk ve çizgi ağı UV'ye göre ölçekleniyor. Bu yüzden orada çizgiler ~110 birim arayla dev, soluk kurdeleler halinde çıkıyordu. Yeni varsayılan desen dünya uzayında bir caustic:
  - Noktaları küçük daireler çizen bir Voronoi'nin kenarları. Arama konumu düşük frekanslı gürültüyle bükülüyor, hücreler yuvarlak ve düzensiz.
  - Çizgi `fwidth` ile sabit ekran kalınlığında.
  - Çok daha büyük ve yavaş bir gürültü ağı yer yer söndürüyor; karo zemin gibi değil, suyun üstünde gezen ışık gibi okunuyor.
  - Kameradan 22-48 birim arasında sönüyor, 48'den sonra Voronoi hiç hesaplanmıyor.
- Shader artık yalnızca seçili deseni hesaplıyor; eskisi her pikselde iki çizgi ağını da hesaplıyordu. Telefonda su ekranın çoğunu kapladığı için önemli.
- Panel: `Water Pattern` (Caustics / Lines (old) / None) ve `Water Caustic Size` (dünya birimi, varsayılan 2.4). Opacity/Speed/Thickness ikisinde de geçerli. Shader hata yakalayıcıyla yüklendi, hata yok; üç seçenek de ekran görüntüsünde doğru.

## 4 Aralık 2026 (24) — Reed outline'ı iki kenarda, reed rüzgarı

- Kaan'ın geri bildirimi: reed'in yapraklarında bir tarafta outline olmuyor; bunlar da rüzgarda hareket etsin.
- **Outline neden tek tarafta**: outline'lar pixel pass'in derinlik kenarından geliyor (`patchPixelDepthEdge`). Kenar ölçüsü 1/z'nin üç noktalı ikinci farkı, artı "daha yakın olan taraf çizer" testi. Kameraya doğru eğik ince bir yaprağın bir kenarında içerdeki komşu DAHA YAKIN. Orada yaprağın kendi yükselişi (s) arka plana düşüşü (d) götürüyor: `wl + wr - 2w = s - d`, nearer testi de aynı şekilde sıfıra iniyor. Diğer kenarda ikisi toplanıyor (`d + s`), çizgi çıkıyor. Reed yaprağı zemine yakın durduğu için d küçük, bu yüzden tam o tarafta kör kalıyordu. Çimen yapraklarında da aynı şey vardı.
- **Düzeltme**: `sideBreak` — her dört yönde bu pikselden daha uzak komşuya olan adım, o komşunun bir piksel ötesine kendi eğiminden ne kadar büyükse o kadar kenar: `max(0, (w - w1) - |w1 - w2|)`. Herhangi açıdaki düz bir yüzeyde 1/z ekranda doğrusal olduğu için iki adım eşit, sonuç 0; ufuk şeridi geri gelmiyor. Gerçek bir silüette ise arka planın kendi eğimi yaprağınkiyle uyuşmadığı için değer büyük. Yalnızca yakın pikseli işaretliyor (tek çizgi kuralı aynı). Eski ölçü ile `max` alınıyor, yani eskiden çizilen her şey yine çiziliyor. Kapatma anahtarı: `window.pixelEdgeSideBreak = false`.
- A/B (rüzgar durdurulup aynı kare): kapalıyken çimen ve reed yaprakları yalnızca bir kenardan çizgili, açıkken iki kenardan. Geniş görüşte ağaç taçları, gövdeler ve zeminde yeni bir yanlış çizgi ya da ufukta şerit yok; kıyıda kumun suya düştüğü yerde ince bir silüet çizgisi eklendi.
- **Reed rüzgarı**: `patchReedWind` reed malzemesine ve gölge için paylaşılan bir `MeshDepthMaterial`'a (`customDepthMaterial`; clone() bunu taşımadığı için scatter'da elle veriliyor) aynı vertex yamasını ekliyor. Faz çimenle birebir aynı (`_grassWindUniforms`: klümpün dünya xz'si + çimen saati), yani reed ile etrafındaki çimen birlikte eğiliyor; Grass Wind aç/kapa, hız ve ölçek ikisini de sürüyor. Ağırlık, klümpün kendi yüksekliğinin karesi (kök sabit). Üstünde klümp boyunca değişen hızlı küçük bir titreme var, yapraklar tek kart gibi hareket etmiyor. İtme dünya uzayında hesaplanıp mesh'in yerel uzayına geri çevriliyor (dönüşün transpozu / ölçeğin karesi), çünkü her klümpün kendi rastgele dönüşü ve ölçeği var. Yükseklik modelin kendi bounding box'ından ölçülüyor. `window.reedWindStrength = 0.22` (tepede dünya birimi).
- Headless: 0.8s arayla üç karede kamışın başı ve yaprak uçları yer değiştiriyor, gölge de onlarla birlikte.

## 4 Aralık 2026 (23) — Kazı çatlağı, kalçanın omurgaya katlanması, kesik ağaç kütüğü

- Kaan'ın isteği üç parçaydı: vurulan vokselde vurulan yerde çatlak dokusu; vururken üst vücut yan duruyor, belden yukarısı klibin kendisindeki gibi olsun (spine'da blend); delik ağacın altını gösterdiğinde ağacın bizden taraftaki yüzü görünsün.
- **Çatlak**: terrain tek parça triplanar bir mesh olduğu için bloğa ayrı malzeme verilemiyor. Bunun yerine bloğun yüzüne, yüzeyden 1cm dışarıda tek bir decal quad konuyor (`_crackMesh`, levelGroup'ta, depthWrite kapalı, polygonOffset). İlk ara vuruşta kazmanın kafa noktası (`(0, 0.62, 0)`, grip fit'inin zemine nişan aldığı nokta) alınıyor. Komşusu boş olan yüzler arasından kafaya en çok bakan seçiliyor (aşağı kazarken üst yüz, ileri kazarken yan yüz), kafa o yüze izdüşürülüp kenardan taşmayacak kadar içeride tutuluyor. Doku seeded RNG ile canvas'a çiziliyor: merkezden 4-6 ana çizgi ve dallar. Her vuruşta aynı seed ile `f = yapılan vuruş / toplam` kadarı çiziliyor; yani çatlak her vuruşta yalnızca uzuyor, dallar sonraki vuruşlarda çıkıyor. Blok kırılınca ya da session bitince gizleniyor (`endDigSession`).
- **Kalça → omurga**: Dig.fbx'in Hips izi vuruş boyunca 18-31° sapma (yaw) ve 14-21° öne eğilme (pitch) taşıyor, omurga da geri dönerek göğsü buna göre yerleştiriyor. Üst vücut split'i Hips'i bacaklara bıraktığı için bu dönüş kayboluyordu. Tam klip ile split arasında göğüs yönü 0.75-1.10 aralığında 22-57° ayrışıyordu ("yan duruyor"). `makeUpperBodyClip`'e opsiyonel `hipsRef` eklendi: `spine' = hipsRef⁻¹ · hipsClip(t) · spine(t)`. hipsRef, bacakların altında durduğu poz olan idle klibinin ilk karesindeki kalça; katlarken spineBlend yumuşatması uygulanmıyor. Ölçüm: katlamadan sonra göğüs yönü beş örnek zamanda da tam klible birebir aynı. Kafa pozisyonunda ~10cm fark kalıyor, çünkü bu kalçanın KONUMundan geliyor ve o bacaklarda kalmalı. `window.digHipsFold` (panelde "Dig Hips Fold", 0 = eski split).
- **Kazma tutuşu yeniden fit**: göğüs vuruşa daha çok döndüğü için elin temas anındaki çerçevesi değişti. pickfit2 ile aynı hedefe (ayakların 1.2 önündeki zemin) yeniden oturtuldu: `[-9.62, 20.61, 7.67]` / `[-0.6573, -0.6746, 0.2774, 0.1895]`. Canlı vuruşta sap arkadan yukarı, sonra ileri-aşağı gidiyor; yana sapma ≤0.06.
- **Kesik ağaç**: önceden delik gövdeyi yerden itibaren kesiyor, halkalı kapak yerde (0.04) yatıyordu; deliğin içinde geniş, yassı bir disk vardı ve önünde kabuk yoktu. Artık TreeBody'nin ağaç kökü uzayındaki yüksekliği `TREE_STUMP_CUT_Y = 0.6`'nın altındaysa dither deliği uygulanmıyor. Bunun için vertex shader `uStumpRow` (gövde uzayı → kök uzayı y satırı, her klonda aynı) ile `vStumpY`'yi hesaplıyor. Kapak bu yükseklikten dilimleniyor ve oraya konuyor. Gövde 0-1.3 arası neredeyse silindir (yarıçap 0.97 → 0.88, dallar ~1.6'dan başlıyor), bu yüzden kesit tek temiz bir halka. `_treeStumpRadius` hâlâ zemin dilimi (çim temizliği için). `_stumpOnUniform` yalnızca kapak eklenen seviyelerde açık (buildLevel sıfırlıyor). `scatterVoxelTrees` ağaçlarına da kapak eklendi.
- Headless doğrulama: Island Cave'de karakter bir ağacın hemen arkasına konunca delikteki ağaçlar diz hizasında kesik kütük olarak görünüyor: önde kabuklu yan yüz, üstte halkalı kesit. Kazıda 8 vuruşluk blokta 4. vuruştan sonra dondurulmuş karede çatlak bloğun üst yüzünde, karaktere yakın kenarda, dallanmış halde.

## 4 Aralık 2026 (22) — Pickaxe'in tutuş ekseni

- Kaan'ın geri bildirimi: pickaxe'in ekseni yanlış, vururken sağa açılıyor.
- Ölçüm: eski tutuş (konum (0,-0.02,0.04), x ekseninde -PI/2.4 - baştan beri tahmindi) temas anında sapı sağa-aşağı (+0.51 sağ) baktırıyordu.
- İlk düzeltme denemesi yanlış referansa göre yapıldı: tam gövde `dig` klibi üzerinden. Oysa oyunda artık `dig_upper` + `idle_lower` oynuyor; kalça dik, omurga yumuşatılmış, el temas anında bambaşka bir yerde. O tutuş oyunda yukarı-sağa bakıyordu. İkinci fit oyundaki kombinasyonun aynısıyla yapıldı: temas karesinde (0.90) sap avuçtan (bilek→el ucu %55, sapın dibi yumruktan 8cm dışarıda) ayakların 1.2 önündeki zemine yöneliyor, sivri uçlar elin hareket yönünde.
- **Sabit bir tutuş yetmiyor**: klip 0.75-0.85 arasında bileği sert döndürüyor ve ele sabitlenmiş HER sap yönü o an sağa savruluyor. Arandı: 4000 yön içinde en iyisi bile 0.80'de 0.78 yana gidiyordu. Bu yüzden `alignHeldPickaxe()` vuruş sürerken her karede sapın vücudun sağ eksenindeki bileşenini döndürerek siliyor (sap vuruş düzleminde kalıyor). Vuruşla birlikte yumuşakça devreye girip çıkıyor; sap neredeyse tamamen yana baktığı anlarda (bastırılacak bir düzlem yönü yokken) kendini söndürüyor. İskelet pozlandıktan SONRA çalışıyor (bacak IK'sından sonra, taşınan objenin ikinci yerleştirmesiyle aynı yerde), `tickHeldPickaxe` ise animasyondan önce çalışıyordu.
- Bir hata yakalandı: `q.slerpQuaternions(id, q, k)` - three.js önce ilk argümanı `this`'e kopyalıyor, hedef ile bitiş aynı nesne olunca düzeltme hep kimlik dönüşümüne iniyordu. Ayrı bir geçici değişkenle çözüldü.
- Headless doğrulama: canlı vuruşta sapın yönü karakter ekseninde izlendi: arkada (0.64-0.72) → yukarıda (0.77-0.81) → önde (0.85) → temasta ileri-aşağı (0.89+). Yana sapma ≤0.18 (eskiden 0.94). Yandan dondurulmuş karelerde kazma başın arkasında kalkık, sonra yukarıdan öne, temasta önündeki zemine giriyor (kafa bloğun içinde, amber hayalet görünüyor); idle'da bacağın önünde aşağı sarkıyor.

## 4 Aralık 2026 (21) — Kazı: çoklu vuruş, punch scale pop'u, üst vücut split

- Kaan'ın geri bildirimi: dig'in başı hâlâ yavaş, daha hızlı olmalı, birkaç kez vurmalı, vurduğu anda kollarda yumruklardaki gibi scale olmalı, alt vücut normal lokomosyon kalmalı (vuracağı yere giderken yürüsün).
- **Kesim yeniden ölçüldü**: sağ el klip boyunca 0.05s'de bir örneklendi. 0-0.40s el gövdenin arkasına ve yukarı gidiyor, 0.40-0.60s yayın tepesine yükseliyor (hâlâ yavaş, 1.5-3.8 u/s) - önceki 0.45 kesimi bu yavaş kısmın yarısını bırakıyordu. 0.60-0.90 asıl vuruş (6-8 u/s), 0.90'da el dibe vuruyor ve hız tek örnekte 6.8'den 2.8'e düşüyor: temas. 1.2s sonrası bir saniyelik dinlenmeye dönüş. Yeni pencere: `digTrimStart 0.60` → `digSwingEnd 1.10`, temas `digImpactTime 0.90`, varsayılan hız 1.5x → bir vuruş ~0.33s (punch ~0.37-0.40s).
- **Punch'taki scale kodda değil, kliplerin içinde**: punch FBX'lerinde Arm/ForeArm boy ekseninde (Y) 1.27'ye, Hand her yönde 1.49'a çıkan scale keyframe'leri var (~0.07s çıkış, ~0.17s iniş). Dig.fbx'te hiç yok. `addImpactScalePop()` aynı eğriyi dig klibine, iki kolun Arm/ForeArm/Hand kemiklerine, temas anı (0.90) tepe olacak şekilde yazıyor (klip 1.5x oynadığı için zaman 1.5 ile yayıldı, ekranda punch hızında). Pickaxe sağ elin çocuğu olduğu için o da el ile birlikte büyüyor.
- **Üst vücut split**: `dig_upper` (makeUpperBodyClip) + aynı klibin ikinci kopyası `dig_upper_b`. Vuruşlar arka arkaya zincirleniyor ve bir action kendisiyle crossfade yapamıyor - iki kopya sırayla kullanılınca her yeni vuruş öncekinin temas pozunun üstüne 0.08s'de fade ediyor, yayın tepesine sıçramıyor. Bacaklar `baseMoveState + '_lower'` (idle/walk/run/strafe/jump/fall), punch'ların kullandığı aynı split.
- **Çoklu vuruş (`_digSession`)**: tek DIG basışı bir bloğu `digHitsToBreak` (varsayılan 3, panelde slider) vuruşla kırıyor; vuruşlar kendiliğinden zincirleniyor, session sürerken tekrar basmak bir şey yapmıyor. Zamanlama mixer'da değil game_js'te (slider değişikliği sonraki vuruştan itibaren geçerli); her vuruş `digSwingSerial`'ı artırıyor, `animate()` bunu görünce diğer kopyayı kesim noktasından başlatıyor. Her temas anında blok hâlâ aynı hedef ve hâlâ yerinde mi diye bakılıyor - yürüyüp uzaklaşınca ya da kamerayı çevirince session vuruşsuz bitiyor. Ara vuruşlarda ses + birkaç kırıntı + wireframe küpün dışa doğru sekmesi, sonuncusunda eskisi gibi tam kırılma. Session süresince karakter bloğa dönüyor (hareket yokken eskiden döndürülmüyordu, olduğu yöne sallıyordu). Otomatik yürüyüş varınca da artık doğrudan kırmıyor, session başlatıyor.
- Headless doğrulama: gerçek DIG basışında üç vuruş 0.60'tan başlayıp ~0.33s'de bir, `dig_upper`/`dig_upper_b` sırasıyla oynadı; her temasta el 1.47x, kol 1.26x'e çıkıp geri döndü; bacaklar `idle_lower`'da kaldı; blok üçüncü temasta (~0.9s) kırıldı, GRASS +1, ardından idle'a fade. Vuruş sırasında W basılıyken bacaklar `run_lower` (zıplayınca `jump_start_lower`/`fall_lower`) oynarken üst vücut dig'e devam etti. Temas anı ekran görüntüsünde karakter bloğa dönük, bloktan kırıntılar saçılıyor.

## 4 Aralık 2026 (20) — Dig trim, menzil dışındayken otomatik yürüyüş, pickaxe hayaleti

- Kaan'ın isteği üç parçaydı: dig animasyonunun yavaş başlangıcı ("baş") kesilsin; DIG'e basınca karakter vurabileceği yere otomatik yürüsün; elindeki pickaxe bir bloğun içine girdiğinde kaybolmak yerine daha silik/başka renkte görünsün.
- **Trim**: Dig.fbx'in canlı bir `AnimationAction`'ı sıfır deltaTime ile tarayıp (`action.time`'ı elle ilerletip `char.rightHandBone`'un world konumunu her karede örnekleyerek) bir hız eğrisi çıkarıldı - klip 0'dan ~0.45s'ye kadar yavaşça kolu kaldırıyor (1.3-3.1 u/s), hemen ardından asıl vuruşa geçiyor (4-7.75 u/s, ~0.85s'de tepe). `window.digTrimStart = 0.45` (panelden "Dig Trim Start" slider'ıyla da ayarlanabilir) tam bu geçiş noktası - `fadeToAction('dig', dur)` klibi sıfırladıktan HEMEN sonra, ama sadece o geçişin olduğu karede `digAction.time = digTrimStart` ile ileri atlıyor (throw'un kendi trim-skip'iyle birebir aynı desen).
- **Otomatik yürüyüş**: kazı hedef küpü (`digTargetVoxel`) karakterin HER ZAMAN 1 küp önünde, sabit bir konumda hesaplanıyor (mevcut, değiştirmediğim bir sistem) - yani "menzil dışı" durumu aslında karakterin o küpe henüz yeterince yaklaşmamış olması (ör. bir duvara/kayalığa uzaktan bakıp DIG'e basmak). DIG'e basıldığında o anki küpte voksel YOKSA (`hasVoxel` false) ve kazma modu açıksa, `_digAutoWalking` devreye giriyor: TAKE butonunun otomatik yürüyüşüyle birebir aynı teknik - `input.left.x/y`'yi her karede `digTargetVoxel`'in (kendi kendini güncelleyen) dünya konumuna doğru hesaplayıp yazıyor, böylece eğim/çarpışma/animasyon bedava geliyor. 2.5 saniyede hedefte hâlâ voksel bulunamazsa sessizce vazgeçiyor (sonsuz döngü yok); move joystick'ine (`#base-left`) dokunulursa anında iptal oluyor.
- **Pickaxe hayaleti**: Character'ın kendi `xrayMeshes`/`setXrayVisible()` tekniğiyle aynı yöntem (depthTest/depthWrite kapalı, şeffaf, soluk amber bir klon - oyuncunun duvar arkasında görünür kalması için kullanılan teknik, burada kamera değil voksel doluluğu test ediliyor). Pickaxe'in "ucu" (`_pickaxeTipLocal`, sap+kafa birleşim yüksekliği) her karede dünya konumuna çevrilip o hücrede voksel var mı diye bakılıyor; varsa normal pickaxe gizleniyor, hayalet kopyası gösteriliyor.
- **Headless doğrulama (bu turda, önceki turdaki "hedefleme hiç voksel bulamıyor" bulmacası tamamen çözüldü)**: Önceki oturumda kazı reticle'ının her denemede "üstünde voksel yok" dönmesinin sebebi bulundu - BİR HATA DEĞİL, sistemin kendi tasarımı: küp varsayılan olarak karakterin GÖVDE yüksekliğinde duruyor (düz zeminde bu, ayaklarının bastığı yüzeyin BİR ÜSTÜ, yani boş hava) - zemini kazmak için mine butonunu aşağı doğru sürükleyip küpü bir kat indirmek gerekiyor (`voxelEditYOffset`). Bunu doğru yapınca (`window._debugDig()` gibi geçici bir debug hook'la, sonra kodu temizleyip kaldırdım): offset -1'de `hasVoxel: true` bulundu, gerçek bir DIG basışı anında 'dig' animasyonuna geçti, voksel anında silindi, `ppInventory.grass` arttı, süre dolunca 'idle'a döndü - UÇTAN UCA gerçek bir dig ilk kez bu turda doğrulandı. Offset 0'da (hedefte voksel yokken) DIG'e basınca karakterin konumunun değiştiği (otomatik yürüyüş tetiklendi), düz zeminde hiçbir yönde hedef bulunamadığından 2.5s sonra sessizce 'idle'a döndüğü, hiçbir vuruş/envanter değişikliği olmadığı doğrulandı. Pickaxe hayaleti: karakteri geçici olarak zemine gömüp (`char.group.position.y -= 3`) ucu bilinen bir dolu hücreye denk getirince `ghostVisible` anında `true` oldu, normal konuma dönünce `false`'a döndü; aynı bayrak gerçek bir dig sallanışı boyunca da izlendi - o sırada hedef voksel zaten anında silindiği için (dig'in kendi "anlık silme" tasarımı) hayalet orada tetiklenmedi, bu beklenen davranış.

## 4 Aralık 2026 (19) — Dig.fbx bağlandı (kazı combosunun ilk klibi)

- Kaan `Animations/Interactions/Dig.fbx`'i ekledi - daha önce konuşulan "punch gibi combosu olacak" kazı mekaniğinin ilk animasyon dosyası (diğerleri geliyor).
- `Push.fbx`/`Pull.fbx`/`Carry.fbx` ile aynı yöntemle `anims` listesine `{ name: 'dig', file: 'Animations/Interactions/Dig.fbx' }` olarak eklendi; `setupActionProperties`'teki LoopOnce+clampWhenFinished listesine de katıldı (yoksa varsayılan LoopRepeat ile sonsuz döner, throw/punch klipleri gibi TEK SEFER oynaması gerekiyor).
- Sadece tek klip olduğu için (henüz gerçek bir combo state machine'i değil - punch'ın punchState'i gibi bir şey kurmak şimdilik erken, elde sadece bir klip varken o aşırı mühendislik olurdu), `window.digSwingTimer` ile `throwTimer`'ın birebir aynı şeklini kullandım: DIG her gerçek vuruşta (voxel silinince) klibin kendi süresine ayarlanıyor, her karede azalıyor, `Character.animate()`'teki dispatch sıfırdan büyükken 'dig'i, bitince normal idle/walk/run'a dönüyor - carry/throw gibi hareketi hiç kilitlemiyor.
- Art arda hızlı DIG basışlarının klip zaten oynarken "donup kalması"nı önlemek için digBtn handler'ı her gerçek vuruşta `char.actions['dig'].reset()` çağırıyor - `fadeToAction` zaten aktif bir action'ı sessizce atlıyor (erken return), yoksa ikinci vuruş görsel olarak hiç yenilenmezdi.
- Panelde yeni bir kontrol: Voxel Terrain kategorisinin en üstünde "Dig Swing (more to come...)" alt başlığı altında "Dig Anim Speed" slider'ı (`window.digSwingSpeedMult`, varsayılan 1.0x) - klibin kendi süresi 2.27s ölçüldü, bu hıza göre Kaan ayarlayabilir.
- Headless doğrulama: klibin başarıyla yüklendiği ve süresinin 2.267s olduğu doğrulandı; `window.digSwingTimer`'ı elle 2.0'a ayarlayınca `char.activeAction`'ın anında 'dig'e geçtiği, süre dolunca kendiliğinden 'idle'a döndüğü, ekran görüntüsünde karakterin kolunun idle'dan farklı, kazma sallar gibi bir pozda olduğu görüldü. Gerçek bir DIG basışıyla uçtan uca (voxel hedefleme + animasyon) test edilemedi - bu test oturumunda mevcut `local_voxel` seviyesinde kazı hedefleme reticle'ı sürekli "üstünde voksel yok" döndürdü (muhtemelen zemin bevel/grid uyuşmazlığı, benim bu turda değiştirdiğim bir şey değil); gerçek oyunda Kaan'ın kendi testinde bunun çalıştığını doğrulaması gerekiyor.

## 4 Aralık 2026 (18) — TAKE joystick'ten uzaklaştı, uzak pickup'lar için otomatik yürüyüş

- Kaan'ın isteği: TAKE butonu move joystick'e çok yakındı, biraz uzaklaştırılsın; ayrıca pickup'ı alabileceğin mesafe genişletilebilir, ama eğer "kontrolcü çalışmıyorsa" (ör. joystick isabetli basılamıyorsa) TAKE'e basmak karakteri objeye kendiliğinden götürsün.
- `#take-btn` artık `#carry-btn`'in yerini paylaşmıyor (ui-alt portrait/landscape'te kendi konumu var) - ikisi `right:155/bottom:150` (portrait) ve `right:115/bottom:175` (landscape) gibi `#base-left`'e (move joystick, ui-alt'ta sağa, `right:90`'a taşınmış durumda) yakın bir noktayı paylaşıyordu; şimdi portrait'te `right:195/bottom:160`, landscape'te `right:175/bottom:190` - joystick'ten hem yatayda hem dikeyde daha uzak.
- `RESOURCE_PICKUP_RADIUS` (TAKE butonunun/outline'ın belirme mesafesi) 0.9'dan 2.2'ye çıkarıldı. Ama uzanma animasyonu hâlâ çok daha yakından (`TAKE_REACH_RADIUS = 0.95`) oynanıyor gerçekçi durması için - TAKE'e o aradaki bir mesafeden basılırsa (0.95-2.2 arası) karakter önce objeye otomatik yürüyor, sonra (0.95'in içine girince) kendiliğinden uzanma+alma akışı başlıyor.
- Otomatik yürüyüş, `char.group.position`'ı elle taşımak yerine oyunun kendi joystick girdisini (`input.left.x/y`) her karede hedefe doğru hesaplayıp yazıyor - böylece eğim hızı, çarpışma, koşu/yürüme animasyonu gibi her şey bedava geliyor, sanki gerçek bir joystick o yöne tutulmuş gibi. `cameraTheta`'ya göre ters çevriliyor (`mAng = cameraTheta + atan2(curX,curY)` formülünün tersi) çünkü hareket girdisi kameraya göreceli.
- Joystick'e (move stick'in kendi tabanına, `#base-left`) her ne zaman gerçekten dokunulursa otomatik yürüyüş anında iptal oluyor - kontrol anında geri geliyor, tıpkı istenen "kontrolcü çalışıyorsa onu kullan" davranışı gibi.
- Headless doğrulama: karakteri bir flint'ten 1.8 birim uzağa (eski 0.9 menzilin dışında, yeni 2.2'nin içinde) ışınlayıp TAKE'in belirdiği, basınca karakterin objeye doğru hareket ettiği ve sonunda `ppInventory.flint`'in arttığı doğrulandı; ayrı bir denemede TAKE'e basıp hemen joystick tabanına sahte bir pointerdown göndererek otomatik yürüyüşün o anda durduğu ve envanterin artmadığı doğrulandı; ekran görüntüsünde yeni TAKE konumunun joystick'ten belirgin şekilde ayrıldığı görüldü.

## 4 Aralık 2026 (17) — Resource pickup'lar artık TAKE butonuyla alınıyor

- Kaan'ın isteği: pickup'lar (flint/grass/wood/stone/reed) daha da büyüsün (özellikle odunlar), üstüne basar basmaz alınmasınlar - yaklaşınca beyaz outline çıksın, carry'deki gibi ya beklenince ya da bir TAKE butonuyla alınsın, karakter objeye carry'deki gibi uzansın, sonra normal idle/koşuya dönsün, ve ne alındıysa bir bildirim çıksın.
- Kapsam kararı: iki seçenekten (bekleyince otomatik alma vs. TAKE butonu) sadece butonu yaptım - ikisi birden gereksiz karmaşıklık olurdu, buton tek başına isteği karşılıyor.
- `RESOURCE_PICKUP_GEO` tekrar büyütüldü (~1.4x, flint/grass/stone; wood ~1.5x - "özellikle odunları" isteğiyle diğerlerinden biraz daha fazla büyüdü).
- `tickResourcePickups()` artık temasla almıyor: her karede 0.9 birim içindeki EN YAKIN pickup'ı buluyor (`_takeTarget`), busy durumlarda (carry/mine/build/ragdoll/havada) gizliyor. `#take-btn` (CSS/HTML'i `#carry-btn`'in her satırına eklendi - ikisi hiç aynı anda görünmüyor, yer/boyut/responsive kuralları paylaşmaları için) bu hedef varken beliriyor.
- `updateCarryOutline()`'daki mevcut beyaz outline mekanizması (`carryTargetObj` neyi çiziyorsa) `_takeTarget` yoksa `carryTargetObj`'a, o da yoksa `_takeTarget.mesh`'e bakacak şekilde genişletildi - aynı outline/mask shader'ı, ikinci bir kaynak sadece.
- TAKE'e basınca: `window.isCarryStarting = true` set ediliyor ama `heldCarryable` HİÇ dokunulmuyor (null kalıyor) - CLAUDE.md'deki carry-sway notlarına göre heldCarryable'a bağlı her pozisyon/yerleştirme kodu böylece hiç çalışmıyor, ama punch/hareket/kazı gibi "isCarryStarting'i kontrol eden" her sistem gesture süresince zaten kilitleniyor. `char.playCarryStart()` ile aynı uzanma animasyonu oynuyor; `tickResourcePickups` kendi zamanlayıcısıyla (carry'nin kullandığı aynı `carry_start` süre formülü) gesture bitince alımı kendi yapıyor: `inventory[kind]++`, mesh sahneden siliniyor, `_resourcePickups`'tan çıkarılıyor, `addNotificationToast('+1 ' + LABEL)` ile bildirim çıkıyor, ve `isCarryStarting = false` - `isCarryingObj` hiç true olmuyor çünkü elde kalan bir şey yok, karakter kendiliğinden idle/koşuya dönüyor.
- Headless doğrulama: karakteri sırayla bir flint, bir grass ve mine-mode'daki bir stone'un yanına ışınlayıp TAKE butonunun belirip/kaybolduğu, basınca `ppInventory`'nin arttığı, bildirim container'ına bir toast eklendiği, ve mine moduna geçince (gerçek bir pointerdown+up tap'iyle) TAKE butonunun gizlendiği doğrulandı; hiçbir konsol hatası yakalanmadı.

## 4 Aralık 2026 (16) — Sağ elde pickaxe (kazma modunda)

- Kaan'ın asıl sorduğu "torch'u sağ eline alabilir mi?" sorusuna cevaben, mevcut carry sistemiyle mi (iki el, punch kapanır) yoksa ayrı bir "sağ el ekipmanı" sistemiyle mi diye sordum; cevap konuyu değiştirdi: asıl öncelik kazı mekaniğine combo eklemek (punch gibi), animasyonlarını kendisi hazırlıyor, benden "bi pickaxe yapar mısın? ya da shovel mı yapsak" istendi.
- Pickaxe'i önerdim: mevcut kazı/kazma UI'ı dosyanın her yerinde zaten "pickaxe" diye anılıyor (mineBtn, "pickaxe gizmosu", "pickaxe modu" gibi onlarca yorum) - shovel bu isimlendirmeyle çelişirdi.
- `makePickaxe()`: `makeTorch()`/`makeCampfire()` ile aynı yöntemle (ilkel geometriler - GLB yok) - bir sap (silindir) + bir "göz" (kutu) + göze göre dışa açılı iki sivri uç (koni), basit ama tanınabilir bir pickaxe silüeti.
- `char.rightHandBone`'a doğrudan çocuk olarak ekleniyor (her obje gibi, `mixamorigRightHand` bulundu) - bu da bir şeyi bir kemiğe ilk kez parent yapıyor. Önemli bir tuzak: `char.fbxModel.scale` ~0.0065 (CLAUDE.md'deki carry chest-IK notuyla aynı sabit) ve bunun altındaki her kemiğin scale'i 1, yani bir kemiğe doğrudan eklenen bir obje de aynı ~154x küçülmeyi miras alıyor - önce pickaxe sahneye ekleniyor ve `matrixWorld`'den konumu doğru çıkıyor ama ekranda görünmüyordu (154x küçük). `_heldPickaxe.scale.setScalar(1 / char.fbxModel.scale.x)` bunu telafi ediyor.
- Sadece kazma modunda görünür (`voxelEditMode` true iken) - henüz bir vuruş animasyonu olmadığı için poz/tutuş yer tutucu, Kaan'ın combo animasyonları gelince yeniden ayarlanacak.
- Headless doğrulama: `mixamorigRightHand`'e bağlandığı ve `visible` değerinin kazma moduyla birlikte açılıp kapandığı doğrulandı; kamerayı yakınlaştırıp karakterin yanında net bir sap+kafa şekli olarak görüldü.

## 4 Aralık 2026 (15) — Reed yeniden boyutlandı ve adı değişti (BAMBOO → REED)

- Kaan'ın geri bildirimi: önceki boyut (~0.5-0.66 birim, diğer dört pickup'la aynı) bu sefer çok küçük kaldı - ince, seyrek yapraklı bir obje aynı bounding-box yüksekliğinde dolu bir şekilden (koni, dodekahedron) daha küçük okunuyor. Headless'ta birkaç ölçek denendi (eldeki modelin orijinal ~11 birimlik ölçeğinden 3x küçültülmüş hâli ekran görüntüsünde en iyi okunanıydı); yeni ölçek 0.135-0.18, ~1.5-2 birim yükseklik (karakterin ~2.3 biriminin yarısından biraz fazla).
- Kaan ayrıca içeriği doğruladı: "reed olacak" - yani dosyanın (bamboo.glb) kalması, ama ne olduğunun (sazlık/kamış) adıyla anılması isteniyor. `BAMBOO`/`bamboo` olan her kullanıcıya görünen ve kavramsal isim `REED`/`reed` oldu: `BAG_ITEMS`, `inventory`, `_resourcePickups`'a giren `kind`, fonksiyon/değişken adları (`scatterForestLinearReeds`, `reedModel`, `REED_MIN_GAP` vb.). Sadece gerçek dosya adı (`bamboo.glb`) ve ona referans veren loader/log satırları aynı kaldı - dosyanın kendisi hâlâ o isimde.
- Headless doğrulama: yeni yükseklik 1.56 birim ölçüldü (34 tanesi yerleşti); ekran görüntüsünde karakterin yanında net, makul boyutlu bir sazlık demeti olarak görünüyor; `ppInventory.reed` üstüne yürüyünce 0'dan 1'e çıktı.

## 4 Aralık 2026 (14) — Bambu küçüldü ve artık toplanabiliyor

- Kaan'ın geri bildirimi: bambu çok büyük konmuş, ve o da alınabilir bir obje olmalı (sadece dekor değil).
- Ölçüm: canlı bir bambu kümesinin dünya-uzayı bounding box'ı scale 0.81'de ~9 birim yükseklik verdi, yani kaynak model scale 1'de ~11 birim - bariz bir dekorasyon ölçeği, el boyutu bir eşya değil. Yeni ölçek 0.045-0.06 (`BAMBOO_SCALE_MIN`/`BAMBOO_SCALE_RANGE`), bu da ~0.5-0.66 birimlik bir yükseklik veriyor - diğer dört pickup'la aynı büyüklük sınıfında (headless'ta ölçülen: 0.553).
- Artık toplanabiliyor: `_forestBamboo` dizisi kaldırıldı, bambu kümeleri doğrudan `_resourcePickups`'a `{mesh, kind:'bamboo'}` olarak giriyor - `tickResourcePickups` zaten `item.mesh.position`'dan başka bir şey okumuyor, Group da Mesh de aynı şekilde çalışıyor. `BAG_ITEMS`'a ve `inventory`'ye yeni bir `bamboo` satırı eklendi (çantada BAMBOO olarak görünüyor).
- Headless doğrulama: yeniden boyutlandırılmış bir kümenin yüksekliği 0.553 birim ölçüldü; karakteri üstüne yürütünce `ppInventory.bamboo` 0'dan 1'e çıktı; ekran görüntüsünde kıyı kumunda küçük, makul boyutlu kümeler halinde görünüyor.

## 4 Aralık 2026 (13) — Pickup'lar büyütüldü; bamboo.glb hakkında bulgu

- `RESOURCE_PICKUP_GEO`'daki dört şekil de ~2.4x büyütüldü (flint koni yarıçapı 0.09→0.22, grass ikosahedron 0.16→0.38, wood silindir yarıçapı 0.08→0.17, stone dodekahedron 0.15→0.32) - headless ekran görüntüsünde karakterin yanında artık net bir obje olarak okunuyor, önceki boyutta neredeyse görünmeyen bir benekti.
- Zemin ofseti artık her şeklin kendi `geometry.boundingBox`'ından türetiliyor (`RESOURCE_PICKUP_OFFSET`), elle ayarlanmış sabit bir sayı yerine - boyut tekrar değişirse obje otomatik yere oturuyor, gömülmüyor/havada kalmıyor.
- Bulgu (kod değişikliği değil): `bamboo.glb`'yi sahneye koyan kodun kendisi doğru çalışıyor (doğru dosyayı yüklüyor, doğru yere - kıyı kumuna - seriyor), ama dosyanın içindeki dokunun kendisi sazlık/kamış gibi görünüyor - düz yeşil bir arkaplan üzerine ince sivri şekiller ve üstte bulanık kahverengi lekeler, gerçek bir bambu kümesi değil. Arkaplan rengi (yeşil) oyunun çim rengine çok yakın olduğu için kesilmiş/şeffaf bir kart gibi okunuyor ama `material.transparent` kapalı - yani bu, Kaan'ın eklediği dosyanın kendi içeriği, serpme kodundaki bir hata değil.

## 4 Aralık 2026 (12) — Forest linear (voxel) açılış seviyesi, eşya pickup'ları, bambu

- Oyun artık `local_forest_linear_voxel` ile açılıyor (`populateLevelsAndLoad`'daki fallback Island Cave'den değişti; `?level=` ve `window.startLevel` hâlâ üstüne geçiyor).
- Yeni: `scatterForestResourcePickups()` - Forest linear (voxel)'e FLINT/GRASS/WOOD/STONE'dan onar tane (`window.forestResourceBudgetPerKind`), grass'ın kendi raycast-serpme tekniğiyle (rastgele nokta, zemine iniş, yukarı-bakan yüzey, su altı hariç, aralarında min. boşluk) zemine serpiliyor. Her biri kendi rengiyle basit bir placeholder mesh (koni/ikosahedron/silindir/dodekahedron - `BAG_ITEMS`'ın swatch renkleriyle eşleşiyor, gerçek model/ikon gelene kadar). `tickResourcePickups()` her karede karaktere 0.9 birim yaklaşanı çantaya ekliyor (`inventory[kind]++`, `bagChanged()`), meshi sahneden siliyor. Bu seviyenin hiç taş vokseli yok, yani WOOD ve FLINT'in (ve aslında STONE'un da) buradaki tek kaynağı bu pickup'lar - kazı hâlâ GRASS veriyor ama STONE vermiyor.
- Yeni: Kaan'ın eklediği `bamboo.glb`, `scatterForestLinearBamboo()` ile sahneye giriyor - aynı raycast-serpme, ama "kıyı" aramak için dikdörtgenin kendi HALF_W/HALF_L sabitlerine ihtiyaç duymadan, iniş noktasının YÜZEYİ KUM mu diye bakıyor (`surfaceKind(...) === 'sand'`): kum sadece kıyı halkasında var (ana dikdörtgenin üstü her yerde toprak), yani "kuma iniyor" zaten "kıyıda" demek. Budget 50 (`window.forestBambooBudget`), aralarında 1.4 birim boşluk; headless'ta 42 tanesi yerleşti, X'leri ana şeridin ±21 m genişliğinin dışında (±23-25), Z boyunca şeridin tüm uzunluğuna yayılmış - kıyı halkasının beklenen şekli.
- `_voxelDecor`'a eklemedim (`_forestBamboo`/`_resourcePickups` ayrı diziler): o dizinin okuyucuları (`placeTreeRings`, `cullGrassUnderTrees`) her girdinin bir ağaç olduğunu varsayıyor.
- Headless doğrulama: varsayılan `level-select` değeri `local_forest_linear_voxel` çıktı; sahne taraması flint/grass/wood/stone rengindeki mesh sayısını tam 10'ar olarak doğruladı; karakteri bir flint'in üstüne ışınlayınca `ppInventory.flint` 1'e çıktı ve o mesh sahneden silindi (9 kaldı); bambu `userData.isForestBamboo` ile sayıldı (42) ve konumları kıyı halkasıyla eşleşti; ekran görüntüleri spawn'da ve bir pickup'ın yanında alındı; kazma/B/çanta butonları hâlâ görünür, pickaxe modu hâlâ açılıp kapanıyor (regresyon yok).

## 4 Aralık 2026 (11) — Forest linear'ın voksel versiyonu

- Yeni dosya `forest_linear_voxel_level.js`: Island Cave'in kurduğu kalıbın aynısı (düz dikdörtgen voksel blok + bir kıyı halkası), SDF'siz - şekil zaten bir dikdörtgen olduğu için gerek yok. Yarı-genişlik 7, yarı-uzunluk 29 küp (cubeSize 3'te ~45×177 m), gerçek linear forest'in `forestLinearWidth`/`forestLinearLength` (44×176) ölçüsüne küpe yuvarlanmış halde denk düşüyor. Taban y=-2, kum y≤0, çim/toprak üst katman y=1; kıyı halkası bunun bir altında (y=0), island'daki `addShoreRing` ile aynı mantık ama artık köşeleri yuvarlamak için dikdörtgenin dışına mesafe testiyle (SDF yerine).
- `game_js.js`'e bağlama: `onVoxelLevel()`, `voxelGridLevel()`, çanta/kazma/B görünürlüğü ve `buildAuthoredVoxelGrass` dispatch'i yeni seviyeyi de kapsıyor (hepsi Island Cave'in zaten bulunduğu yerlere eklendi). `buildLevel()`'de yeni bir "else if" dalı terrain'i kuruyor; postbuild dekor dalında `scatterForestLinearVoxelTrees()` çağrılıyor.
- Ağaçlar `scatterVoxelTrees` (authored voxel zeminin kullandığı aynı genel serpme) ile, budget 110 (`window.forestVoxelTreeBudget`). Spawn'ın etrafını değil, şeridin TÜM uzunluğunca ortada 7.2 m genişliğinde bir yürüyüş koridorunu ağaçsız bırakan tek bir `avoid` kutusu var - ilk denemede koridor yoktu ve karakter düz yürüyünce bir gövdeye saplanıp kaldı.
- `treeModel` henüz yüklenmemişken çağrılırsa (ilk yüklemede olası), Island'ın kendi `scatterIslandTreeClumps` düzeni gibi 500 ms'de bir yeniden dener.
- Hikâye yok: companion, düşman çifti, atlanacak yarık ya da bitiş yıldızı yok - Island Cave gibi dijilenebilir/inşa edilebilir bir kum havuzu.
- Headless doğrulama: terrain 3996 voksel (Node simülasyonuyla kesit alınıp kıyı halkasının doğru basamaklandığı doğrulandı); spawn'dan iterek şeridin sonuna kadar yüründü, kıyıda deniz görünüyor; kazma bir hücreyi kazdı; B ile FIRE yerleştirildi ve yandı; kazma/B/çanta butonları görünür.

## 4 Aralık 2026 (10) — Bloklar bedava, çantada eşyalar

- Blok maliyeti kaldırıldı (`haveBlock`/`inventoryFree` yok). ADD her zaman koyuyor, etiketinde sayı yok.
- Çanta artık eşya tutuyor (`BAG_ITEMS`): flint, grass, wood, stone. Kazmada `cubeSoundName` okunuyor: 'Rock' → stone, 'Grass' (üstü açık, iz/su altında olmayan toprak) → grass. Çıplak toprak ve kum bir şey vermiyor. WOOD ve FLINT'in henüz kaynağı yok. Renkler model/ikon gelene kadar yer tutucu.
- Panelde "BUILD (free)" altında bloklar (soil, rock, sand) ve B objeleri listeleniyor. Panel yedi kutuyla uzadığı için `top: 10px`'e alındı, ADD/B butonlarını kapatmıyor.
- Headless: çimenli toprak → GRASS 1; ROCK koyup kazınca → STONE 1; çanta boşken ADD çalışıyor.

## 4 Aralık 2026 (9) — Ateş ışık hacmi geri alındı

- `addFireGlow` ve ışık kürelerinin shader'ı istek üzerine kaldırıldı (bkz. (7)). Aynı commit'teki B grid düzeltmesi yerinde kaldı.

## 4 Aralık 2026 (8) — Kazmayı sürükleyerek açmak

- Kazma kapalıyken butona basınca katman 0'dan başlıyor; dikey sürükleme (55 px'te bir kat) artık kapalıyken de `voxelEditYOffset`'i değiştiriyor. Küp `_minePointerDown` sayesinde zaten görünüyordu. Bırakınca sürükleme ağırlıklı dikeyse (|dy| ≥ 8 ve |dy| ≥ |dx|) kazma açılıyor ve seçilen kat korunuyor. Yan sürükleme eskisi gibi yalnız kamerayı çeviriyor. Düşman yakınsa kapalıyken hiçbir şekilde açılmıyor.
- Headless (gerçek fare): 62 px aşağı ile açıldı ve önündeki zemin bloğunu kazdı. 90 px yan ile kapalı kaldı. 62 px yukarı ile açıldı. Dokunuşla kapandı.

## 4 Aralık 2026 (7) — B gridi, ateşin ışık hacmi

- B'nin snap gridi görünmüyordu. `tickBuildWarmup`, ısıtma için `buildGridLines`/`buildGridDots`'u kameranın 4 m arkasına taşıyıp orada bırakıyordu. Bu iki objenin geometrisi dünya koordinatında, yani objenin orijinde durması gerekiyor; grid hep o kadar kaymış çiziliyordu. Isıtma bitince pozisyonları sıfırlanıyor. Headless: B açılınca grid karakterin çevresinde.
- Ateş ışık hacmi (`addFireGlow`): her ateşte bir küre. Her piksel bakış ışınının merkeze en yakın mesafesinden yoğunluk hesaplıyor, böylece her açıdan kenarsız bir ışık bulutu görünüyor. Additive, ön yüzler ve depth test açık: zeminin altında kalan yarı görünmüyor. Kamp ateşinde 1.4 (×1.6 = 2.24 m), meşalede 1.1 yarıçap. Güç `window.fireGlowStrength` (0.5): gece tam, gündüz üçte biri (güneş yüksekliğinden). Ateş başına bir draw call. Hayalet önizlemede de görünüyor.

## 4 Aralık 2026 (6) — Çanta, kazma hedefi önde, kıyı şeridi, Island'da ayak izi

- Çanta (inventory) ilk sürüm: sağ üstte gece-gündüz butonunun altında `#bag-btn`, yanında `#bag-panel` açılıyor. Kazılan blok `surfaceKind` ile çantaya giriyor (stone → rock). ADD bir tane harcıyor; çanta boşsa ADD reddediyor ve soluk. ADD etiketi sayıyı gösteriyor ("SOIL 3"). B objeleri bedava, panelde "BUILD (B)" altında listeleniyor. `window.ppInventory`, `window.inventoryFree = true` maliyeti kapatıyor. Çanta oturum içinde tutuluyor, kaydedilmiyor. Headless: iki kazma ile soil 2 oldu, ADD bir blok koydu ve 1'e indi.
- Kazma küpü B gibi: butona basınca karakterin baktığı yönde başlıyor (`_mineAimFacingTheta`), kamera dönünce eski kamera yönüne geçiyor. Headless: karakter +x'e, kamera +z'ye bakarken ilk kazı +x'teki hücreden; kamera dönünce kameranın yönünden.
- Island kıyı şeridi (`addShoreRing`): y=-1 katmanının dışına 1 küp genişliğinde kum, dibi y=-2'ye kadar dolu. Kenar sudan 3.84 m yüksekken şeridin üstü 0.84 m. En alt katman değişmediği için `lift` ve su seviyesi aynı. `window.islandShoreWidth` (0 = yok).
- Island'da ayak izi ve adım sesi yoktu: `tickFootprints` ve `tickFoeSteps` yalnızca `local_voxel` ve grid seviyelerine bakıyordu. İkisi de `onVoxelLevel()` oldu. Headless: kum şeridinde yürüyünce izler görünüyor.

## 4 Aralık 2026 (5) — B başlangıcı, düşman kilidi, fence direkleri, meşale, kenardan zıplama

- B açılınca hedef, karakterin baktığı yönde 0.75 küp önde başlıyor (`_buildAimFacingTheta`). Kamera 0.03 rad'dan fazla dönünce eski kamera-ileri yönüne geçiyor. Headless: kameradan bağımsız olarak 1.6–2.8 m önde; kamera dönünce 1.60 ve 2.03 m.
- Düşman kilidi: voxel bölümünde 10 m içinde yüklü, ragdoll olmayan bir bot varsa B ve kazma kapanıyor ve soluklaşıyor (opacity 0.35). Basmak bir şey açmıyor (`tickEnemyBuildLock`). Headless: ENEMY ile bot gelince B'ye basmak modu açmadı.
- Sil ve çevir butonları objeyi koyma butonunun hemen üstüne alındı (üç yerleşimde de).
- Fence: çevir butonu gizli, yerine yeşil ✔ (`#build-btn-run`) çıkıyor. Fence butonuna her basış bir direk koyuyor ve bir öncekinden buna çit çekiyor. ✔ zinciri bitiriyor (`finishFenceRun`). Headless: 3 basış ve ✔ sonrasında zincir duruyor.
- Jar'daki sarı çerçeve "taşıyabilirsin" outline'ıydı: konan jar hemen önünde kaldığı için hedef oluyordu. B/kazma modunda artık gösterilmiyor.
- Ateş sesi: 2 m içinde 0.45 yerine 0.16, 2/d ile azalıyor. Meşalede ayrıca yarısı.
- Meşale (TORCH): sap, kömürleşmiş baş, iki küçük alev quad'ı (`addFlameQuads` kamp ateşiyle ortak). Havuzdaki ateş ışığını 1.65 m'de kullanıyor, sesi yarım. Isıtmaya eklendi. Gece görüntüsünde çevresini aydınlatıyor.
- Ada kenarından zıplama: oto-zıplama karşıda iniş yeri bulamazsa vazgeçiyordu. Artık kenarın 1 m ötesinde zemin su seviyesinin altındaysa suya zıplıyor. Headless: adanın 5 farklı kenarında 5/5 zıpladı (1.4–1.7 m yükselme).

## 4 Aralık 2026 (4) — Ateş sesi ve gölgesi, gövde gölgeleri, B objesi önde

- Ateş sesi: yüklemede üretilen 6 saniyelik bir döngü (uğultu, hışırtı, saniyede ~14 çıtırtı, ara sıra odun patlaması). Sonu başına harmanlanıyor, ek yeri duyulmuyor. Tek bir döngü kaynağı var ve yalnızca sesi ayarlanıyor: en yakın ateşe 2 m'de tam (0.45), 2/d ile azalıyor, 25 m'de susuyor. Headless: döngü bir kez başladı; seviye yakında 0.375, ~17 m'de 0.05, menzil dışında 0.
- Ateş gölgesi: panelde "Campfire shadows" (varsayılan kapalı). PointLight gölgesi açılıyor (256'lık harita, 8 m menzil). Harita yalnızca 25 m içinde bir ateş varken yeniden çiziliyor (`shadow.autoUpdate`). Kutuyu açıp kapamak bir kerelik shader derlemesi yapıyor. Gece ekran görüntüsünde karakterin ateşten düşen gölgesi görünüyor.
- Island'da ağaç gövdeleri gölge düşürüyor (14/14). Başka seviyelerde performans için hâlâ kapalı.
- B objesi önde: hedef nokta kameranın yatay ileri yönünde, karakterin en az 0.6 küp (1.8 m) önüne itiliyor (`window.buildAimMinAhead`). Kamera dönünce yön de dönüyor. Ölçüm (7 kamera açısı): eskiden bazı açılarda 0.6–0.9 m önde, yani karakterin üstünde; şimdi hepsinde 1.46–2.4 m önde.

## 4 Aralık 2026 (3) — Gün batımında gölge savrulması

- Ay gölgesi eklenirken gölge ışığının yönü güneşten aya `lerp` ile karıştırılıyordu. İkisi neredeyse zıt yönde olduğundan ara yön tepeden geçip ters azimuta dönüyordu, üstelik ışık hâlâ yarı şiddetteyken (simülasyon: 18:30'da tilt 0°, şiddet 0.54). Gölgeler alacakaranlıkta birkaç saniyede zemin boyunca geri savruluyordu.
- Artık yön karıştırılmıyor, değiştiriliyor. Güneş ışığı eskisi gibi kendi yönünde sönüyor (şiddet × gündüz), yön gündüz 0'a inince aya geçiyor. Ay payı sonra güneşin -0.28 ile -0.5 yüksekliği arasında açılıyor; geçişin iki yanında ışık sıfırda. Gündüz ışığı değişmedi.
- Tarayıcıda gerçek ışıkla doğrulandı: 19.0'da şiddet 0.02, 19.1'de yön aya geçti ve şiddet 0.00, 20.0'da ay gölgesi tam (0.12).

## 4 Aralık 2026 (2) — Sesler yüklemede üretiliyor

- Sentezlenen sesler (adım, kazma, patlama, su) artık sayfa yüklenirken, AudioContext olmadan ham dizilere üretiliyor (44.1 kHz, her makro görevde bir take). İlk dokunuşta `armAudio` yalnızca bunları AudioBuffer'a kopyalıyor. İlk dokunuşta henüz bitmemiş bir take bittiğinde dönüştürülüyor.
- Ölçüm (headless): ilk dokunuşun olduğu kare 145 ms'den 9.1 ms'e indi. İlk dokunuşta 56 tampon oluştu, sesler çalıyor.

## 4 Aralık 2026 — B modu shader'ları yüklemede

- FIRE seçilince yapılan ısıtma artık her voxel bölümünün ilk iki karesinde yapılıyor (`tickBuildWarmup`, render'dan hemen önce). Bütün B hayaletleri, snap ızgarası, noktalar, gizmo ve bir ateş kameranın arkasına konup frustum culling kapalı çiziliyor. GPU kırpıyor, ekranda bir şey görünmüyor, programlar oyunun gerçek render yolundan derleniyor.
- Ölçüm (`linkProgram` sayacı, ses kurulduktan sonra): B açılışı 13.8 ms, FIRE seçimi 9.4 ms, yerleştirme 10 ms; yüklemeden sonra hiç program derlenmedi. Önce FIRE seçiminde 10 program ve yaklaşık 100 ms'lik bir kare vardı.
- Not: headless'ta B'nin ilk basışında görülen 145 ms ses sentezindendi (`synthGround`): ses sistemi oturumdaki ilk dokunuşta kuruluyor ve testte ilk dokunuş B'ydi. Gerçek oyunda ilk dokunuş daha önce olur. Ama ses sentezi ilk saniyelerde kare başına bir take üretiyor; büyük 1 s'lik sesler telefonda kare atlatabilir.

## 3 Aralık 2026 (gece, 4) — Ufka kadar deniz, ateşte takılma

- Island Cave denizi ve deniz tabanı ada boyutundaki karelerden 900 yarıçaplı disklere çevrildi (kamera uzak düzlemi 1000, sis kenarı ondan önce kapatıyor). Köpük testi CircleGeometry'yi daire olarak okuduğu için başka değişiklik gerekmedi. Voxel maskesi ızgara dışını maskelemiyor. `window.islandSeaRadius` ile değiştirilebilir.
- Kamp ateşi takılması: ateş başına bir PointLight sahnedeki ışık sayısını değiştiriyor, three.js de bütün aydınlatılan shader'ları yeniden derliyordu. Artık tek ateş ışığı baştan sahnede duruyor (ateş yokken şiddeti 0) ve her karede oyuncuya en yakın ateşe taşınıyor. Öteki ateşler alev shader'ıyla parlıyor.
- Ateşin kendi malzemeleri de ilk yerleştirmede derleniyordu. `renderer.compile()` eşleşmedi: oyun kendi hedefi ve ışıklarıyla çiziyor, compile'ın ürettiği programlar ilk yerleştirmede yeniden derlendi (2 program, 35 ms'lik kare). Sahneyi bütünüyle derlemek ise gizli objeleri de derleyip 1.1 s sürdü. Çözüm: FIRE seçilince bir ateş iki kare boyunca oyuncunun 4 m altında, zeminin içinde çiziliyor. Ölçüm (`linkProgram` sayacı): yerleştirmede 0 yeni program, en uzun kare 10.5 ms (normal kare 9–11 ms). Taşlar ve kütükler artık gölge düşürmüyor.

## 3 Aralık 2026 (gece, 3) — Asılırken gövdenin kayaya girmesi

- Island duvarları düz değil, ±0.2 m dalgalı. Asılma konumu tek bir göğüs hizası ışınından hesaplanıyordu; duvar göğsün altında ya da üstünde dışarı taşınca kalça ve gövde kayanın içinde kalıyordu. Delik ışınının hedefi (karakter + 0.55) kayanın içine düşünce de gövdeye delik açılıyordu.
- Ölçüm: 7 ledge'den birinde ([3,0,6]) gövde ızgara yüzeyinin 17 cm içindeydi ve delik açılıyordu. Başka birinde göğüs çıkıntının 13 cm içindeydi, hedef nokta dışarıda kaldığı için delik açılmıyordu.
- Düzeltme (`hangWallBulge`): duvar kalçadan başa dört yükseklikte (grup + 0.35/0.75/1.15/1.55) yalnızca tutunulan nesneye karşı yatay ışınlarla yoklanıyor. Karakter en dışarı taşan noktanın 0.06 önüne alınıyor; ek itme en fazla 0.35. Hem tutunma anında hem asılıyken her karede uygulanıyor. Düz ve içe eğik duvarlarda değişiklik yok. `window.hangBulgeOff = true` eski davranışa döndürüyor.
- Headless: 7 ledge'in hepsinde delik kapalı (occ 0), asılma yüksekliği değişmedi, hepsinde tutunma ve tırmanma çalışıyor.

## 3 Aralık 2026 (gece, 2) — Kamp ateşi, kütük kesiti, ay gölgesi, bulut preset'i

- Island Cave açılış seviyesi oldu (`?level` verilmezse).
- Asılırken delik: ışının tutunulan kayaya ait bütün çıkış parçaları atılıyor (tutuş noktasına 2.5 birimden yakın olanlar da). Headless: engel olmayan dört kamera açısında occlusion 0; kameranın gerçekten kayanın arkasında kaldığı iki açıda delik açılıyor.
- Kamp ateşi B listesinde (FIRE): taş halka, eğik kütükler, üç çapraz düzlemde shader alevi (gürültüyle yukarı akan damla biçimi, tepesi sallanıyor) ve titreyen PointLight. Alev normal alfa karışımlı; additive açık çimde soluk sarıya dönüyordu. 3 m'lik voxel'e göre 1.6× ölçekli. Not: ilk ateşi koymak ya da silmek ışık sayısını değiştirdiği için bir kerelik shader derleme takılması yapabilir.
- Kütük kesiti: gövde mesh'i (TreeBody) zemin seviyesinde dilimlenip kesit çıkarıldı. Taban altıgen, yarıçapı ~1.0; yukarıdaki 0.45'lik gövde değil. Halkalı doku ile her Island ağacının içinde duruyor, delik gövdeyi açınca görünüyor.
- Gövde içindeki çimler kaldırıldı (Island, authored ve sonsuz seviyeler). Island'da 47 tutam silindi, gövde içinde kalan 0.
- Ay gölgesi: gece gölge düşüren ışık aya dönüyor ve ay ışığının %40'ını taşıyor (`window.moonShadowShare` 0.08). Kalanı gölgesiz ay ışığında.
- Bulut panelinde preset menüsü: Default (sayfanın ilk açılış değerleri) ve Dense (ekran görüntüsündeki ayarlar).

## 3 Aralık 2026 (gece) — Stage ızgarası, stage sisi, gece-gündüz butonu

- Stage'ler 2B ızgarada: (sx, sz) aşaması (2r+1)² tile'lık bir kare. Bulunduğun aşama hep yüklü. 8 komşudan 5 tile'dan yakın olduğun her biri yükleniyor (kenarda o yön, köşede iki yön ve çapraz). Komşu 7 tile'dan uzaklaşınca boşaltılıyor. Aşama ancak sınırdan 1 tile içeri girince değişiyor, sınırda gidip gelmek yükleme yaptırmıyor. Headless: 2 sütun ötede aşama değişmedi, geri dönüşte yükleme olmadı, 6 sütunda değişti. Aynı anda en fazla 4 aşama yüklü (676 tile; eski düzende 3, 507).
- Dere 4 yönde de devam ediyor. Mağara, patika ve kapı yalnızca ana satırda (z=0).
- Stage sisi: arazi, çim, taş, ağaç, deniz ve deniz tabanı, bulunduğun aşamanın karesi dışında sahne sis rengine karışıyor (18 m yumuşak kenar, en fazla 0.8). Girince eski ve yeni kare arasında 3 saniyelik geçiş var: yeni aşamanın sisi yavaşça kalkıyor.
- Gece-gündüz butonu: voxel seviyelerinde sağ üstte. Paneldeki döngü butonunu tetikliyor; döngü çalışırken buton sarı yanıyor.
- Island'da ağaç gövdeleri (TreeBody) daha küçük ve zayıf kesiliyor, yapraklar eskisi gibi.
- Not: `node --check game_js.js` Node 24'te `.js` dosyasında string içindeki gerçek yeni satırı kaçırıyor. Kontrol artık `.mjs` kopyasıyla yapılıyor.

## 3 Aralık 2026 (akşam) — Island Cave: tepe, ağaçlar, koni deliği

- Spawn ana tepenin üstünde. Tepelerde ağaç öbekleri (5 öbek, öbek başına birkaç ağaç, her biri ayrı bir küpte), çiçekler ve çim var.
- Oyuncu deliği koni şeklinde: karakterde dünya yarıçapı 0.6, kameraya doğru birim başına 0.7 büyüyor, ekranda en fazla 0.8. Kuyu dibindeki karakterde ağız geniş açılıyor.
- Çim, çiçek ve ağaçlar delikte kesiliyor. Ağaçlar kendileri de engel sayılıyor. Paylaşılan malzemeler bozulmasın diye her kaynak malzemeden tek bir kopya süsleniyor.
- Island artık voxel seviyesi sayılıyor: authored seviyedeki B, ENEMY butonu ve buton yığını geliyor, JUMP butonu authored'daki gibi gizli.
- Tutunulan kaya artık her açıdan tanınıyor: ışın kayadan duvar düzleminde çıkıyorsa o kaya tutunulan kaya sayılıyor.
- Oyunda "i" butonu: yenilikler listesi, en yeni üstte, saatli (changelog.js).

## 3 Aralık 2026 — Su boşlukları ve kazma sonrası FPS düşüşü

- Sorunlar headless Chrome'da yeniden üretildi: kıyıya su seviyesinde bir çentik kazılıp oyuncu içine yerleştirildi, ekran görüntüleri ve CPU profili alındı.
- Su boşlukları: `c38d223`'teki doğrusal (linear) doluluk örneklemesi, iç köşelerde maskeyi boş hücreye taşırıyordu; kazılmamış adada 0 m², tek çentikten sonra suda 3.5 m², deniz tabanında 7.2 m² delik. Maske artık en yakın hücreyi okuyor ve açık yüzeylerden 0.3 birim içeride başlıyor (bevel payı); boş hücrede kesme yapısal olarak imkânsız. Ekran görüntüsünde kemer şeklindeki delik kayboldu.
- FPS düşüşü: overlay ya da shader değil. Her kazma arazinin BVH'sini siliyordu ve Island Cave arazisi yeniden kurulumdan muaf tutulmuştu; ilk kazmadan sonra tüm raycast'ler 16 bin üçgene kaba kuvvetle gidiyordu (karenin %87'si, kare başına 18 ms). BVH artık her düzenlemeden sonra `indirect` olarak yeniden kuruluyor: çentik içinde 54 → 144 FPS (masaüstü headless). Yeniden kurma düzenleme başına ~8 ms.
- Telefonda doğrulanmalı: dönemeçlerde su, mağara içi ve derin kazıda FPS.
- Telefon testi: FPS genelde 60. Su maskesi duvar içinde yalnızca bevel pahlarında pay bırakacak şekilde daraltıldı; ambush çukurları da maskeyi güncelliyor. Mağara overlay'i varsayılan olarak kapatıldı (paneldeki kutuyla açılır), mağarada da yuvarlak delik kullanılıyor.
- İniş animasyonu: düz zeminde IK iniş sırasında hiç çalışmıyordu. Asıl neden, 0.125 s'lik Landing klibinin 0.2 s'lik geçişin içinde kalmasıydı; ayaklar temasta 23–30 cm havadaydı. İnişe 0.04 s'lik ayrı bir geçiş eklendi, leg IK de yalnızca iniş penceresinde açılıyor. Bilekler temastan 2 kare sonra yerde, idle'a geçişte gömülme yok.
- Voxel'in içine düşme: asılma/tırmanma boşluk testi voxel araziyi hiç görmüyordu (softObstacle). Artık ızgaraya soruluyor: asılma noktasının sütunu, ayakta durma noktası ve asılma noktasının üstündeki tırmanma yolu boş hücrede olmalı; Island Cave'de ledge-top kontrolü de açıldı. Headless: açık ledge'de tırmanma çalışıyor, asılma noktasının üstü kapalıyken tırmanma reddediliyor ve CLIMB ipucu griye dönüyor.
- Düzeltme: ilk sürüm her tırmanmayı reddediyordu. Ledge noktası kenardaki pahta, küp tepesinin 0.17–0.25 m altında; ayakta durma örneği ledge'in kendi küpüne düşüyordu. Örnekler artık ledge'in 0.4 m üstünden başlıyor. Island'daki gerçek ledge'lerde tutunulan her yerde tırmanma çalışıyor, üstü kapalı olanlarda reddediliyor.
- Oyuncu deliği yarıçapı: taban, oyuncu silüetinden hesaplanıyor; kaya oyuncudan uzakta bittikçe (1–8 birim) ayardaki yarıçapa çıkıyor, kamera voxel içindeyse ×1.35. Tırmanırken delik kapanmıyor, derinlik payı 1.0'a çıkıyor. Ölçüm: dar kuyu 0.127, tünel 0.204.
- Tepede voxel varken tırmanamama kontrolü artık seçenek: paneldeki "Voxel climb headroom check" kutusu, varsayılan kapalı. Kapalıyken alçak boşluğa tırmanmaya yine izin veriliyor.
- Dar bevel radius'lu voksellere tutunma: headless'ta yeniden üretilemedi. Bevel 0.12 ve 0.18'e sabitlenip 9 ledge'e düz ve ±0.5 rad açıyla zıplandı; 54 denemenin hepsinde tutunma ve tırmanma başarılı.
- Island Cave'e çim eklendi (sütun tepelerine, authored voxel çimiyle aynı yoldan).
- Mağaradan tepeye merdiven: sağ duvar boyunca 8 basamak, her biri bir küp yükseklikte; tavanda basamak boyunca şaft açıldı. Headless'ta 8 basamak tutunup tırmanılarak tepeye çıkıldı.
- Su maskesi voxelSubdiv=2'de (küp 1.5) test edildi: kıyı çentiğinde ve dönemeçlerde delik yok.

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
