package dev.kiwiapps.knowledge

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Login(model: KnowledgeModel) {
    var email by remember { mutableStateOf("") }
    // Never put credentials into an Activity saved-state Bundle.
    var password by remember { mutableStateOf("") }
    val focus = LocalFocusManager.current
    val enabled = !model.submitting && model.retrySeconds == 0 &&
        email.contains('@') && email.trim().toByteArray().size <= 254 && password.isNotEmpty()
    val submit = {
        if (enabled) {
            focus.clearFocus()
            model.signIn(email, password)
        }
    }

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            Modifier.weight(1f).widthIn(max = 440.dp).fillMaxWidth().verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(if (WindowInsets.isImeVisible) 24.dp else 144.dp))
            Image(painterResource(R.drawable.knowledge_mark), null, Modifier.size(64.dp))
            Text("Log in", Modifier.padding(top = 16.dp).semantics { heading() },
                style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
            Text("Local development server", Modifier.padding(top = 8.dp, bottom = 32.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
                Column {
                    TextField(
                        value = email, onValueChange = { email = it; model.clearLoginError() },
                        modifier = Modifier.fillMaxWidth().semantics { contentType = ContentType.Username },
                        placeholder = { Text("Email address") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email,
                            autoCorrectEnabled = false, imeAction = ImeAction.Next),
                        keyboardActions = KeyboardActions(onNext = { focus.moveFocus(FocusDirection.Down) }),
                        enabled = !model.submitting, colors = fieldColors(),
                    )
                    HorizontalDivider(Modifier.padding(horizontal = 16.dp))
                    TextField(
                        value = password, onValueChange = { password = it; model.clearLoginError() },
                        modifier = Modifier.fillMaxWidth().semantics { contentType = ContentType.Password },
                        placeholder = { Text("Password") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { submit() }),
                        enabled = !model.submitting, colors = fieldColors(),
                    )
                }
            }
            model.loginError?.let {
                Text(it, Modifier.padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite },
                    color = MaterialTheme.colorScheme.error, textAlign = TextAlign.Center)
            }
            Spacer(Modifier.height(16.dp))
        }
        ActionButton(
            title = if (model.retrySeconds > 0) "Try again in ${model.retrySeconds}s" else "Continue",
            busy = model.submitting, enabled = enabled, onClick = submit,
            modifier = Modifier.widthIn(max = 440.dp).fillMaxWidth().padding(vertical = 16.dp).heightIn(min = 52.dp),
        )
    }
}

@Composable
internal fun fieldColors() = TextFieldDefaults.colors(
    focusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
    unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
    disabledContainerColor = MaterialTheme.colorScheme.surfaceContainer,
    unfocusedIndicatorColor = Color.Transparent,
    disabledIndicatorColor = Color.Transparent,
    focusedIndicatorColor = Color.Transparent,
)
