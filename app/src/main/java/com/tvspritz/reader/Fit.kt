package com.tvspritz.reader

object Fit {
    /**
     * Factor (<= 1) to shrink text by so that its extent either side of the pivot
     * ([left], [right]) stays within the room available on that side.
     */
    fun scale(left: Float, right: Float, leftRoom: Float, rightRoom: Float): Float {
        var k = 1f
        if (left > leftRoom) k = minOf(k, leftRoom / left)
        if (right > rightRoom) k = minOf(k, rightRoom / right)
        return k
    }
}
