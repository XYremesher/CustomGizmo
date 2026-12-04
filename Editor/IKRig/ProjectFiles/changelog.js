// What's new, shown by the small "i" button (see #info-btn in ClimbGame.html).
// Newest FIRST: add each new entry at the top of the list. Time is local
// (Europe/Istanbul), "YYYY-MM-DD HH:MM".
window.PP_CHANGELOG = [
    { time: '2026-12-04 17:08', text: 'Bloklar yine bedava: ADD çantadan bir şey harcamıyor. Çantada artık eşyalar var: FLINT, GRASS, WOOD, STONE. Taş blok kazınca STONE, üstü çimenli toprak kazınca GRASS geliyor. Çanta paneli en üste alındı, butonların üstüne binmiyor.' },
    { time: '2026-12-04 16:48', text: 'Ateşin etrafındaki ışık bulutu geri alındı.' },
    { time: '2026-12-04 16:46', text: 'Kazma kapalıyken butonu basılı tutup aşağı-yukarı çekmek, açıkken olduğu gibi küpü kat kat indirip çıkarıyor; bırakınca kazma açık kalıyor. Yana çekmek hâlâ sadece kamerayı döndürüyor.' },
    { time: '2026-12-04 16:43', text: 'B’nin snap gridi yeniden görünüyor (shader hazırlığı onu kameranın arkasında bırakıyordu). Ateşin ve meşalenin etrafında yumuşak bir ışık bulutu var: gece belirgin, gündüz hafif.' },
    { time: '2026-12-04 16:36', text: 'Voxel bölümlerinde sağ üstte çanta butonu: kazmayla kazdığın her blok (toprak, taş, kum) çantaya giriyor, ADD ile koymak çantadan bir tane harcıyor. Çanta boşsa ADD soluk. B objeleri şimdilik bedava, çantada listeleniyor. Kazmanın küpü de karakterin baktığı yönde başlıyor, kamerayı çevirince kameraya geçiyor. Island’ın etrafında sudan bir adım yüksek kum şeridi var. Island’da artık ayak izi kalıyor ve adım sesleri var.' },
    { time: '2026-12-04 16:21', text: 'B’ye basınca obje karakterin baktığı yönde, önünde başlıyor; kamerayı çevirince kameraya geçiyor. Yakında düşman varken B ve kazma kapanıyor, soluk görünüyor. Sil ve çevir butonları biraz yukarı alındı. Fence’te çevirme yerine onay (✔) var: fence butonuna her basışta bir direk konuyor, ✔ ile bitiyor. B/kazma modunda jarlarda sarı outline kalmıyor. Ateşin sesi yakında kısıldı. Yeni obje: meşale (TORCH). Adanın kenarından suya doğru yürüyünce karakter zıplıyor.' },
    { time: '2026-12-04 15:51', text: 'Kamp ateşinin çıtırtı sesi var, yaklaştıkça yükseliyor. Panelde “Campfire shadows” seçeneği (varsayılan kapalı): ateş karakterin gölgesini düşürüyor. Island’da ağaç gövdeleri gölge düşürüyor. B ile konan objeler artık karakterin önünde çıkıyor, kamerayı döndürünce yeri de dönüyor.' },
    { time: '2026-12-04 15:34', text: 'Gün batımında gölgelerin hızlıca ters yöne dönmesi düzeltildi: güneş gölgesi kendi yönünde sönüyor, ışık sıfırken aya geçiyor, ay gölgesi sonra yavaşça geliyor.' },
    { time: '2026-12-04 15:31', text: 'Adım, kazma ve su sesleri artık sayfa yüklenirken üretiliyor; ilk dokunuşta sesler hazır ve ilk saniyelerde kare atlaması yok.' },
    { time: '2026-12-04 15:18', text: 'B modu ve kamp ateşinin shader’ları artık bölüm yüklenirken hazırlanıyor: B’yi açmak, FIRE’ı seçmek ve ateşi koymak takılma yapmıyor.' },
    { time: '2026-12-03 17:49', text: 'Island Cave: deniz ve deniz tabanı ufka kadar uzanan diskler. Kamp ateşi koyarken FPS zıplaması giderildi: tek bir ateş ışığı baştan sahnede duruyor ve en yakın ateşe taşınıyor; ateşin shader’ları FIRE seçilince önceden derleniyor.' },
    { time: '2026-12-03 17:38', text: 'Ledge’e tutununca gövde artık kayanın içine girmiyor: duvar kalçadan başa dört yükseklikte yoklanıyor, karakter en dışarı taşan yere göre hizalanıyor. Dalgalı Island duvarlarında gövdeye açılan delik bununla kalktı.' },
    { time: '2026-12-03 17:24', text: 'Island Cave artık açılış bölümü. B menüsünde kamp ateşi (FIRE): hareket eden alev shader’ı ve titreyen ışık. Delik ağaç gövdesini açınca dipte halkalı kesit görünüyor; gövde içindeki çimler kaldırıldı. Asılırken önünde engel yokken delik açılmıyor. Gece ayın belli belirsiz gölgesi var. Bulut panelinde preset menüsü: Default ve Dense.' },
    { time: '2026-12-03 16:56', text: 'Stage seviyeleri artık 4 yöne açılıyor; komşu aşamalar sisli, girince sis 3 saniyede kalkıyor. Aşama değişimi için sınırın 1 tile ötesine geçmek gerekiyor, sınırda gidip gelince yükleme olmuyor. Voxel seviyelerinde sağ üstte gece-gündüz butonu var. Island’da ağaç gövdeleri delikte az açılıyor.' },
    { time: '2026-12-03 16:40', text: 'Island Cave: oyun adanın tepesinde başlıyor. Tepelerde ağaç öbekleri ve çiçekler var. Delik koni şeklinde: karaktere yakın kaya dar, kameraya doğru genişliyor. Çim, çiçek ve ağaçlar da delikte dither oluyor. ENEMY butonu ve authored voxel B\'si geldi. Tutunduğun kaya her açıdan delinmiyor. Bu "i" butonu eklendi.' },
    { time: '2026-12-03 16:27', text: 'Island Cave: çim; mağaradan tepeye 8 basamaklı merdiven ve tavanda şaft. Tepede kaya varken tırmanmayı engelleme artık panelde seçenek (varsayılan kapalı).' },
    { time: '2026-12-03 16:06', text: 'Asılırken tutunduğun kaya artık delinmiyor; delik o kayanın önünde bitiyor.' },
    { time: '2026-12-03 16:00', text: 'Ledge\'de climb yapamama düzeltildi (kontrol pahın içinden örnekliyordu).' },
    { time: '2026-12-03 15:54', text: 'Voxel\'e asılıp tırmanınca kayanın içine düşme engellendi. Delik yarıçapı, araya giren kayanın oyuncuya uzaklığına göre ayarlanıyor.' },
    { time: '2026-12-03 15:17', text: 'Zıplamadan inişte ayaklar: kısa iniş geçişi ve iniş anında bacak IK.' },
    { time: '2026-12-03 15:04', text: 'Ambush zemini kırınca su maskesi güncelleniyor.' },
    { time: '2026-12-03 14:45', text: 'Mağara overlay\'i varsayılan kapalı; mağarada da yuvarlak delik.' },
    { time: '2026-12-03 14:14', text: 'Su maskesi duvar içinde yalnızca bevel pahlarında pay bırakıyor.' },
    { time: '2026-12-03 12:35', text: 'Dönemeçlerdeki su delikleri ve kazmadan sonra FPS düşüşü (BVH kaybı) düzeltildi.' },
];
