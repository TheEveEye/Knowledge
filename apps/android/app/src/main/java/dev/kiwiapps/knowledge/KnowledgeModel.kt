package dev.kiwiapps.knowledge

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

internal class KnowledgeModel(application: Application) : AndroidViewModel(application) {
    private val api = KnowledgeApi()
    private val store = SessionStore(application)
    private val preferences = application.getSharedPreferences("topics", Context.MODE_PRIVATE)
    private var session by mutableStateOf<Session?>(null)
    val userID get() = session?.userID
    private var read: Job? = null

    var restoring by mutableStateOf(true)
        private set
    var submitting by mutableStateOf(false)
        private set
    var retrySeconds by mutableIntStateOf(0)
        private set
    var loginError by mutableStateOf<String?>(null)
        private set
    var subjects by mutableStateOf<List<Subject>?>(null)
        private set
    var snapshot by mutableStateOf<Snapshot?>(null)
        private set
    var expanded by mutableStateOf(emptySet<UUID>())
        private set
    var failure by mutableStateOf<String?>(null)
        private set
    var loading by mutableStateOf(false)
        private set

    init {
        viewModelScope.launch {
            try {
                session = withContext(Dispatchers.IO) { store.read() }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                forgetSession()
                loginError = "Your Knowledge session could not be restored. Sign in again."
            } finally {
                restoring = false
            }
        }
    }

    fun signIn(email: String, password: String) {
        if (submitting || retrySeconds > 0 || session != null) return
        submitting = true
        loginError = null
        viewModelScope.launch {
            try {
                val signedIn = withContext(Dispatchers.IO) { api.signIn(email.trim().lowercase(), password) }
                if (save(signedIn)) session = signedIn
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                loginError = when {
                    error is ApiFailure && error.status == 429 -> {
                        countdown(error.retrySeconds)
                        "Please wait before trying again."
                    }
                    error is ApiFailure && error.code == "EMAIL_NOT_VERIFIED" -> "Verify your email before signing in."
                    error is ApiFailure && error.status == 401 -> "The email or password is incorrect."
                    error is ApiFailure && error.status == 400 -> "Enter a valid email address."
                    else -> error.description()
                }
            } finally {
                submitting = false
            }
        }
    }

    fun clearLoginError() {
        loginError = null
    }

    private fun countdown(seconds: Int) = viewModelScope.launch {
        retrySeconds = seconds
        while (retrySeconds > 0) {
            delay(1000)
            retrySeconds--
        }
    }

    // Only the active destination can publish a result. A foreground or retry
    // read also revalidates the signed-in user before showing library content.
    fun load(id: UUID?, refresh: Boolean = false) {
        val current = session ?: return
        if (submitting) return
        read?.cancel()
        loading = true
        // Retain the outgoing rows while the Back transition is on screen.
        if (id != null && snapshot?.id != id) snapshot = null
        read = viewModelScope.launch {
            try {
                var verified = current
                if (refresh || subjects == null) {
                    verified = withContext(Dispatchers.IO) { api.validate(current) }
                    if (current.token != verified.token && !save(verified)) return@launch
                    session = verified
                }
                if (id == null || refresh || subjects == null) {
                    subjects = withContext(Dispatchers.IO) { api.library(verified) }
                }
                if (id != null && subjects.orEmpty().any { it.id == id }) {
                    val result = withContext(Dispatchers.IO) { api.subject(verified, id) }
                    snapshot = result
                    val keys = preferences.getStringSet("${current.userID}.$id", null).orEmpty()
                    expanded = result.topicIDs.filterTo(mutableSetOf()) { it.toString() in keys }
                } else if (id != null) {
                    snapshot = null
                }
                failure = null
            } catch (error: CancellationException) {
                throw error
            } catch (error: ApiFailure) {
                if (error.status == 401) {
                    forgetSession()
                    loginError = "Your Knowledge session has ended. Sign in again."
                } else {
                    failure = error.description()
                }
            } catch (error: Exception) {
                failure = error.description()
            } finally {
                if (isActive) loading = false
            }
        }
    }

    fun stopReading() {
        read?.cancel()
        loading = false
    }

    fun expand(ids: Set<UUID>) {
        val id = snapshot?.id ?: return
        expanded = ids
        preferences.edit { putStringSet("$userID.$id", ids.mapTo(mutableSetOf()) { it.toString() }) }
    }

    fun signOut() {
        val current = session ?: return
        if (submitting) return
        stopReading()
        submitting = true
        viewModelScope.launch {
            forgetSession()
            submitting = false
            // Local logout must still work when disconnected.
            withContext(Dispatchers.IO) { runCatching { api.signOut(current) } }
        }
    }

    private suspend fun save(value: Session): Boolean {
        try {
            withContext(Dispatchers.IO) { store.save(value) }
            return true
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            forgetSession()
            loginError = "Your Knowledge session could not be saved securely. Please try again."
            return false
        }
    }

    private suspend fun forgetSession() {
        // Removing the authenticated navigation graph cancels foreground reads.
        // Finish erasing the persisted token before that can happen.
        withContext(NonCancellable + Dispatchers.IO) { runCatching { store.clear() } }
        session = null
        subjects = null
        snapshot = null
        failure = null
        expanded = emptySet()
    }

    private fun Exception.description() = when {
        this is IOException -> "Knowledge could not connect to the server. Check your connection and try again."
        this is ApiFailure && status == 404 -> "This subject is no longer available."
        this is ApiFailure && status >= 500 -> "Knowledge is temporarily unavailable. Please try again later."
        else -> "Knowledge returned an incomplete response. Please try again."
    }
}
