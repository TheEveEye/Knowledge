package dev.kiwiapps.knowledge

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.Proxy
import java.util.UUID
import java.util.concurrent.TimeUnit

internal class ApiFailure(val status: Int, val code: String, val retrySeconds: Int) : Exception()

internal class KnowledgeApi {
    companion object {
        const val ORIGIN = "http://127.0.0.1:18181"
    }

    private val client = OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(30, TimeUnit.SECONDS)
        .build()

    fun signIn(email: String, password: String): Session {
        val body = JSONObject().put("email", email).put("password", password)
        return profile("/api/auth/sign-in/email", body = body)
    }

    fun validate(session: Session) = profile("/api/me", session)

    private fun profile(path: String, previous: Session? = null, body: JSONObject? = null): Session {
        val (response, token) = request(path, previous, body)
        val user = response.getJSONObject("user")
        val id = UUID.fromString(user.getString("id"))
        if (!user.getBoolean("emailVerified") || previous != null && id != previous.userID) {
            throw ApiFailure(401, "INVALID_SESSION", 0)
        }
        return Session(id, requireNotNull(token ?: previous?.token))
    }

    fun signOut(session: Session) {
        request("/api/auth/sign-out", session, JSONObject())
    }

    fun library(session: Session): List<Subject> =
        request("/api/v1/library", session).first.getJSONArray("subjects").objects()
            .map { Subject(it.id(), it.getString("name"), it.getString("createdAt")) }
            .sortedBy { it.createdAt }

    fun subject(session: Session, id: UUID): Snapshot {
        val data = request("/api/v1/subjects/$id/snapshot", session).first
        require(data.getJSONObject("subject").id() == id)
        return Snapshot.parse(id, data.getJSONArray("entries"))
    }

    private fun request(path: String, session: Session? = null, body: JSONObject? = null): Pair<JSONObject, String?> {
        val request = Request.Builder().url(ORIGIN + path)
            .header("Accept", "application/json")
            .header("Origin", ORIGIN)
        if (session != null) request.header("Authorization", "Bearer ${session.token}")
        if (body != null) request.post(body.toString().toRequestBody("application/json".toMediaType()))
        client.newCall(request.build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val code = runCatching { JSONObject(text).optString("code") }.getOrDefault("")
                val delay = response.header("Retry-After") ?: response.header("X-Retry-After")
                throw ApiFailure(response.code, code, delay?.toIntOrNull()?.coerceIn(1, 86400) ?: 60)
            }
            return JSONObject(text) to response.header("set-auth-token")
        }
    }
}
