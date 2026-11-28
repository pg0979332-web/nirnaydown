#include <jni.h>
#include <string.h>

static const char EXPECTED_KEY[] = "@TgKnownTaizen";

JNIEXPORT jstring JNICALL
Java_com_bytedown_app_ByteDownNativePlugin_getNativeActivationKey(JNIEnv *env, jclass clazz) {
    return (*env)->NewStringUTF(env, EXPECTED_KEY);
}

JNIEXPORT jboolean JNICALL
Java_com_bytedown_app_ByteDownNativePlugin_verifyNativeKey(JNIEnv *env, jclass clazz, jstring inputKey) {
    if (!inputKey) return JNI_FALSE;
    const char *str = (*env)->GetStringUTFChars(env, inputKey, NULL);
    if (!str) return JNI_FALSE;
    jboolean match = (strcmp(str, EXPECTED_KEY) == 0) ? JNI_TRUE : JNI_FALSE;
    (*env)->ReleaseStringUTFChars(env, inputKey, str);
    return match;
}
