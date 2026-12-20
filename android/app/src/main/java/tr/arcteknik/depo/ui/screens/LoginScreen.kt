package tr.arcteknik.depo.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.arcteknik.depo.BuildConfig
import tr.arcteknik.depo.ui.AppVm
import tr.arcteknik.depo.ui.ArcMark
import tr.arcteknik.depo.ui.C
import tr.arcteknik.depo.ui.Hint
import tr.arcteknik.depo.ui.Ic
import tr.arcteknik.depo.ui.LabeledField
import tr.arcteknik.depo.ui.MessageBar
import tr.arcteknik.depo.ui.Notice
import tr.arcteknik.depo.ui.Route
import tr.arcteknik.depo.ui.Tone
import java.text.SimpleDateFormat
import java.util.Locale

/** Terminal şifresi 4-8 haneli rakamdır (yönetici: kullanıcı oluştururken doğrulanır). */
private const val PIN_MAX = 8
private const val PIN_MIN = 4

@Composable
fun LoginScreen(vm: AppVm, version: Int) {
    var username by remember { mutableStateOf(vm.repo.prefs.lastUser) }
    var pin by remember { mutableStateOf("") }
    val keyboard = LocalSoftwareKeyboardController.current
    // Açılışta tuş takımı ekranın tamamında görünsün; ekran klavyesi yalnız alana dokununca açılır.
    LaunchedEffect(Unit) { keyboard?.hide() }
    var other by remember { mutableStateOf(false) }
    val busy by vm.sync.busy.collectAsState()
    val progress by vm.sync.progress.collectAsState()
    val empty = remember(version) { vm.repo.db.isEmpty() }
    // Son giriş yapan kullanıcı kartla gösterilir; cihazda yoksa ya da "Başka kullanıcı" seçildiyse ad yazılır.
    val known = remember(version, username) { vm.repo.db.user(username) }
    val showCard = known != null && !other

    fun submit() {
        if (pin.isEmpty()) return
        val u = vm.repo.login(username, pin)
        if (u == null) {
            pin = ""
            vm.error(if (empty) "Cihazda kullanıcı listesi yok. Önce eşitleme gerekli." else "Kullanıcı adı ya da şifre hatalı")
        } else {
            vm.repo.prefs.lastLoginAt = System.currentTimeMillis()
            vm.login(u)
        }
    }

    // 360x640 dp'lik küçük terminalde tuş takımı kaydırmadan sığsın: boşluklar dar, ayar düğmesi köşede yüzer.
    Box(Modifier.fillMaxSize().background(C.Ground)) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(top = 12.dp, bottom = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ArcMark(36.dp, line = C.Accent)
                Text("ARC Depo", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = C.Ink)
            }
            if (empty) {
                Notice(
                    if (busy) progress ?: "Veriler alınıyor…" else "Cihazda veri yok. Ayarlardan sunucu adresini girin ya da demo modunu açın.",
                    Tone.Info,
                )
            }
            if (showCard) {
                val card = RoundedCornerShape(14.dp)
                Row(
                    Modifier.fillMaxWidth().clip(card).background(C.Surface).border(1.dp, C.Line, card).padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(38.dp).clip(CircleShape).background(C.AccentBg), contentAlignment = Alignment.Center) {
                        Text(known!!.name.take(1).uppercase(), color = C.Accent, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    }
                    Column {
                        Text(known.name, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        val at = vm.repo.prefs.lastLoginAt
                        if (at > 0) Hint("Son giriş bu terminalde " + SimpleDateFormat("HH:mm", Locale("tr")).format(at))
                    }
                }
                Box(Modifier.heightIn(min = 28.dp).clickable { other = true; username = ""; pin = "" }.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    Text("Başka kullanıcı", color = C.Accent, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                }
            } else {
                LabeledField("Kullanıcı", username, { username = it.trim() }, onDone = { keyboard?.hide() }, showKeyboardOnFocus = false)
            }

            // Şifre noktaları: yazıldıkça dolar; en az 4 nokta hep görünür.
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.height(20.dp), verticalAlignment = Alignment.CenterVertically) {
                repeat(maxOf(PIN_MIN, pin.length)) { i ->
                    Box(Modifier.size(16.dp).clip(CircleShape).then(if (i < pin.length) Modifier.background(C.Accent) else Modifier.border(2.dp, C.Edge, CircleShape)))
                }
            }
            Hint("Şifrenizi yazın")
            MessageBar(vm.message?.first, vm.message?.second == true)

            // Rakam tuşları: ekran klavyesi açılmaz, okutma ve kısayol karışmaz.
            val canSubmit = username.isNotBlank() && pin.length >= PIN_MIN
            Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9")).forEach { satir ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        satir.forEach { d -> PadKey(Modifier.weight(1f), label = d) { if (pin.length < PIN_MAX) pin += d } }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PadKey(Modifier.weight(1f), icon = Ic.Refresh, desc = "Temizle") { pin = "" }
                    PadKey(Modifier.weight(1f), label = "0") { if (pin.length < PIN_MAX) pin += "0" }
                    PadKey(Modifier.weight(1f), icon = Ic.Check, desc = "Giriş yap", filled = true, enabled = canSubmit) { submit() }
                }
            }
            Spacer(Modifier.height(4.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Hint("Cihaz: ${vm.repo.prefs.deviceName}")
                Hint("Sürüm ${BuildConfig.VERSION_NAME}" + if (vm.repo.prefs.demo) " · demo" else "")
            }
            Hint("İnternet yoksa da giriş yapılır; kullanıcı listesi cihazda saklanır.")
            Spacer(Modifier.height(12.dp))
        }
        IconButton(onClick = { vm.go(Route.Settings) }, modifier = Modifier.align(Alignment.TopEnd).padding(end = 4.dp, top = 4.dp).size(48.dp)) {
            Icon(Ic.Settings, contentDescription = "Ayarlar", tint = C.Muted, modifier = Modifier.size(24.dp))
        }
    }
}

@Composable
private fun PadKey(modifier: Modifier, label: String? = null, icon: ImageVector? = null, desc: String? = null, filled: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    val bg = if (filled) (if (enabled) C.Accent else C.AccentOff) else C.Surface
    Box(
        modifier.height(if (LocalConfiguration.current.screenHeightDp >= 620) 56.dp else 48.dp).clip(shape).background(bg).then(if (filled) Modifier else Modifier.border(1.dp, C.Line, shape))
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (label != null) Text(label, fontSize = 24.sp, fontWeight = FontWeight.SemiBold, color = C.Ink, textAlign = TextAlign.Center)
        if (icon != null) Icon(icon, contentDescription = desc, tint = if (filled) Color.White else C.Muted, modifier = Modifier.size(26.dp))
    }
}
