@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package dev.kiwiapps.knowledge

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.drop

@Composable
internal fun Login(model: KnowledgeModel) {
    val email = rememberTextFieldState()
    // Never put passwords or visibility in the saved state bundle.
    val password = remember { TextFieldState() }
    val busy = model.submitting
    val wait = model.retrySeconds
    val errorMessage = model.loginError
    var reveal by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val enabled = !busy && wait == 0 && '@' in email.text && email.text.length <= 254 && password.text.isNotEmpty()
    val submit = {
        if (enabled) {
            focus.clearFocus()
            reveal = false
            model.signIn(email.text.toString(), password.text.toString())
        }
    }
    LaunchedEffect(email, password) {
        snapshotFlow { email.text to password.text }.drop(1).collect { model.clearLoginError() }
    }
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 468.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(R.drawable.knowledge_mark),
                null, Modifier.size(if (this@BoxWithConstraints.maxHeight < 480.dp) 48.dp else 64.dp))
            Text("Log in", Modifier.padding(top = 16.dp).semantics { heading() },
                style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
            Text("Local development server", Modifier.padding(top = 4.dp, bottom = 32.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            TextField(state = email, modifier = Modifier.fillMaxWidth().semantics { contentType = ContentType.Username },
                label = { Text("Email address") }, leadingIcon = { Icon(painterResource(R.drawable.mail), null) },
                enabled = !busy, lineLimits = TextFieldLineLimits.SingleLine,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email,
                    autoCorrectEnabled = false, imeAction = ImeAction.Next),
                shape = TextFieldDefaults.roundedShape, colors = TextFieldDefaults.tonalColors())
            Spacer(Modifier.height(12.dp))
            SecureTextField(state = password, enabled = !busy,
                modifier = Modifier.fillMaxWidth().semantics { contentType = ContentType.Password },
                label = { Text("Password") }, leadingIcon = { Icon(painterResource(R.drawable.lock), null) },
                trailingIcon = {
                    IconButton(enabled = !busy, onClick = { reveal = !reveal }, shapes = IconButtonDefaults.shapes()) {
                        if (reveal) Icon(painterResource(R.drawable.visibility_off), "Hide password")
                        else Icon(painterResource(R.drawable.visibility), "Show password")
                    }
                },
                textObfuscationMode = if (reveal) TextObfuscationMode.Visible else TextObfuscationMode.Hidden,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                onKeyboardAction = { submit() },
                shape = TextFieldDefaults.roundedShape, colors = TextFieldDefaults.tonalColors())
            if (errorMessage != null) Text(errorMessage,
                Modifier.padding(top = 12.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
            Spacer(Modifier.height(24.dp))
            Button(onClick = submit, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).semantics {
                liveRegion = LiveRegionMode.Polite
            },
                enabled = enabled, shapes = ButtonDefaults.shapesFor(56.dp),
                colors = ButtonDefaults.buttonColors(
                    disabledContainerColor = if (busy) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHighest,
                    disabledContentColor = if (busy) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant),
                contentPadding = ButtonDefaults.contentPaddingFor(56.dp)) {
                if (busy) {
                    LoadingIndicator(modifier = Modifier.size(24.dp), color = LocalContentColor.current)
                    Spacer(Modifier.width(8.dp))
                }
                Text(when { busy -> "Connecting…"; wait > 0 -> "Try again in ${wait}s"; else -> "Continue" },
                    color = if (enabled || busy) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                    style = ButtonDefaults.textStyleFor(56.dp))
            }
        }
    }
}
