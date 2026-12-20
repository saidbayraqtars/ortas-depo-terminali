package tr.arcteknik.depo.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import tr.arcteknik.depo.R

/** ARC Depo v3 paleti: yönetici arayüzüyle (styles.css) aynı. Ana renk petrol, vurgu mercan; sarı kalktı. */
object C {
    val Ink = Color(0xFF14202B)
    val Bar = Color(0xFF0A1B26)
    val BarSub = Color(0xFF9FB4BF)
    /** Ana renk (petrol): düğme dolgusu, etkin okutma çerçevesi, ilerleme. Üstüne beyaz yazı. */
    val Accent = Color(0xFF0E5B6E)
    val AccentBg = Color(0xFFE6F1F3)
    val AccentDark = Color(0xFF0B4756)
    val Sea = Color(0xFF8FD3DC)
    /** Vurgu (mercan): sayaç, bitiren düğme, seçili raf, son okutulan satır. */
    val Coral = Color(0xFFE8613F)
    val CoralBg = Color(0xFFFDEEE9)
    val Ground = Color(0xFFF7F5F0)
    val Surface = Color(0xFFFFFFFF)
    val Line = Color(0xFFE2DED3)
    val LineSoft = Color(0xFFEEEBE3)
    /** İkincil düğme ve adet düğmesi kenarı. */
    val Edge = Color(0xFFCFC9BA)
    val Field = Color(0xFFC9C3B4)
    val Muted = Color(0xFF5B6670)
    val Text2 = Color(0xFF35424D)
    val Ok = Color(0xFF1C7A4A)
    val OkBg = Color(0xFFE3F2EA)
    val OkText = Color(0xFF14583A)
    val Warn = Color(0xFFA84A00)
    val WarnBg = Color(0xFFFFF1E0)
    val WarnText = Color(0xFF7A3600)
    val Err = Color(0xFF9A1C12)
    val ErrBg = Color(0xFFFDECEA)
    val Info = Color(0xFF1F5FBF)
    val InfoBg = Color(0xFFE6EEF9)
    val InfoText = Color(0xFF163F7F)
    val OnlineBg = Color(0xFF12303F)
    val OnlineText = Color(0xFF7EE2A8)
    val OfflineBg = Color(0xFF4A2E12)
    val OfflineText = Color(0xFFFFB86B)
    val Disabled = Color(0xFFE4E0D6)
    val DisabledText = Color(0xFF6B7079)
    /** Pasif artı düğmesi (üst sınıra ulaşıldı). */
    val AccentOff = Color(0xFFB4D2D9)
}

val Sans = FontFamily(
    Font(R.font.plex_sans_regular, FontWeight.Normal),
    Font(R.font.plex_sans_medium, FontWeight.Medium),
    Font(R.font.plex_sans_semibold, FontWeight.SemiBold),
    Font(R.font.plex_sans_bold, FontWeight.Bold),
)

val Mono = FontFamily(
    Font(R.font.plex_mono_medium, FontWeight.Medium),
    Font(R.font.plex_mono_semibold, FontWeight.SemiBold),
)

@Composable
fun DepoTheme(content: @Composable () -> Unit) {
    val base = TextStyle(fontFamily = Sans, color = C.Ink, fontSize = 15.sp, lineHeight = 20.sp)
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = C.Bar,
            onPrimary = Color.White,
            secondary = C.Coral,
            onSecondary = Color.White,
            background = C.Ground,
            onBackground = C.Ink,
            surface = C.Surface,
            onSurface = C.Ink,
            error = C.Err,
        ),
        typography = Typography(
            bodyLarge = base,
            bodyMedium = base,
            bodySmall = base.copy(fontSize = 13.sp),
            labelLarge = base.copy(fontWeight = FontWeight.SemiBold),
            titleMedium = base.copy(fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
        ),
    ) {
        // 2.5.3 (İsmail, 2026-12-18): el terminalinde her şey iri, ürün adı sığmıyordu. Bütün arayüz %10 küçük çizilir.
        val d = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(d.density * UI_SCALE, d.fontScale), content = content)
    }
}

/** Arayüz ölçeği: 1 = Android'in varsayılanı. */
private const val UI_SCALE = 0.9f
